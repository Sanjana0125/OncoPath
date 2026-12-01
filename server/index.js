require('dotenv').config();
const express      = require('express');
const cors         = require('cors');
const cookieParser = require('cookie-parser');
const bcrypt       = require('bcryptjs');
const jwt          = require('jsonwebtoken');
const rateLimit    = require('express-rate-limit');
const fs           = require('fs');
const path         = require('path');
const zlib         = require('zlib');
const readline     = require('readline');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { MongoClient, ObjectId } = require('mongodb');

const app = express();
app.set('trust proxy', 1);

const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOWED_ORIGINS = (process.env.FRONTEND_URL || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || !IS_PROD || ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by CORS'));
  },
  credentials: true,
}));
app.use(cookieParser());
app.use(express.json({ limit: '50mb' }));

// ─── Authentication & JWT Configuration ──────────────────────────────────────
const JWT_SECRET = process.env.JWT_SECRET || (IS_PROD ? null : 'oncopath_local_dev_secret_only_set_env_before_deploy');
if (!JWT_SECRET) {
  console.error('[FATAL] JWT_SECRET environment variable must be set when NODE_ENV=production.');
  process.exit(1);
}
const COOKIE_NAME = 'oncopath_token';

function isHttpsRequest(req) {
  const proto = String(req?.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const origin = String(req?.headers?.origin || '').trim().toLowerCase();
  return Boolean(req?.secure || proto === 'https' || origin.startsWith('https://'));
}

function getCookieOptions(req) {
  const httpsReq = isHttpsRequest(req);
  return {
    httpOnly: true,
    secure: IS_PROD || httpsReq,
    sameSite: IS_PROD ? 'none' : 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  };
}

// Rate limiter for authentication routes (login / register)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // 30 requests per windowMs
  message: { error: 'Too many authentication attempts. Please try again after 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Authentication middleware
function requireAuth(req, res, next) {
  let token = req.cookies?.[COOKIE_NAME];
  if (!token && req.headers.authorization) {
    const parts = req.headers.authorization.split(' ');
    if (parts.length === 2 && parts[0] === 'Bearer') {
      token = parts[1];
    }
  }

  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded; // { id, email, name }
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
  }
}

// ─── MongoDB Configuration ───────────────────────────────────────────────────
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/oncopath';
let mongoClient = null;
let mongoDb = null;
let usersCol = null;
let predictionsCol = null;

async function initMongo() {
  try {
    const timeoutMs = MONGODB_URI.startsWith('mongodb+srv://') ? 8000 : 2500;
    mongoClient = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: timeoutMs });
    await mongoClient.connect();
    mongoDb = mongoClient.db();

    usersCol = mongoDb.collection('users');
    await usersCol.createIndex({ email: 1 }, { unique: true });

    predictionsCol = mongoDb.collection('predictions');
    await predictionsCol.createIndex({ userId: 1, timestamp: -1 });

    console.log(`[MongoDB] Connected to database "${mongoDb.databaseName}" at ${MONGODB_URI.replace(/:[^:@]+@/, ':****@')}`);
  } catch (err) {
    console.warn(`[MongoDB] Notice: Could not connect to MongoDB (${err.message}). Application running in local fallback mode.`);
    mongoClient = null;
    mongoDb = null;
    usersCol = null;
    predictionsCol = null;
  }
}

// ─── In-memory data stores ────────────────────────────────────────────────────
const pairMap        = new Map();   // "drug||cell" -> float[]  (1031 features)
const drugs          = new Set();
const cells          = new Set();
let   featureNames   = [];
const drugResponses  = new Map();   // drug -> { q25, q75, all: sorted [] }
const drugStats      = new Map();   // drug -> { mean, std }
const actualResponses = new Map();  // "drug||cell" -> actual log-IC50
const tissueMap      = new Map();   // SIDM... -> tissue name
const cancerTypeMap  = new Map();   // SIDM... -> cancer_type
const modelNameMap   = new Map();   // SIDM... -> model_name (friendly display name)
const drugsForCellMap = new Map();  // cell -> Set of tested drugs
const cellsForDrugMap = new Map();  // drug -> Set of tested cells

// ─── Data loader ─────────────────────────────────────────────────────────────
const DATA_FILE_PATH = path.resolve(__dirname, process.env.DATA_PATH || '../input.txt');
const META_FILE_PATH = path.resolve(__dirname, process.env.META_PATH || './metadata.csv');
const DEFAULT_ZENODO_URL = 'https://zenodo.org/records/7532963/files/input.zip?download=1';

async function extractInputFromZip(zipPath, targetTxtPath, targetName = 'input.txt') {
  const stat = fs.statSync(zipPath);
  const tailSize = Math.min(stat.size, 65557);
  const fd = fs.openSync(zipPath, 'r');
  try {
    const tailBuf = Buffer.alloc(tailSize);
    fs.readSync(fd, tailBuf, 0, tailSize, stat.size - tailSize);
    let eocdOffset = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
      if (tailBuf.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error('Invalid ZIP archive: End of Central Directory not found.');
    const cdSize = tailBuf.readUInt32LE(eocdOffset + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdOffset + 16);
    const cdBuf = Buffer.alloc(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    let pos = 0;
    let found = null;
    while (pos + 46 <= cdBuf.length) {
      if (cdBuf.readUInt32LE(pos) !== 0x02014b50) break;
      const compressionMethod = cdBuf.readUInt16LE(pos + 10);
      const compSize = cdBuf.readUInt32LE(pos + 20);
      const fnameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);
      const fname = cdBuf.toString('utf8', pos + 46, pos + 46 + fnameLen);
      const base = path.posix.basename(fname.replace(/\\/g, '/')).toLowerCase();
      if (base === targetName.toLowerCase()) {
        found = { compressionMethod, compSize, localHeaderOffset, fname };
        break;
      }
      pos += 46 + fnameLen + extraLen + commentLen;
    }
    if (!found) throw new Error(`Entry "${targetName}" not found inside ZIP archive.`);

    const lfh = Buffer.alloc(30);
    fs.readSync(fd, lfh, 0, 30, found.localHeaderOffset);
    if (lfh.readUInt32LE(0) !== 0x04034b50) throw new Error('Invalid local ZIP header.');
    const lFnameLen = lfh.readUInt16LE(26);
    const lExtraLen = lfh.readUInt16LE(28);
    const dataStart = found.localHeaderOffset + 30 + lFnameLen + lExtraLen;
    const dataEnd = dataStart + found.compSize - 1;

    const tmpOut = `${targetTxtPath}.tmp`;
    const readStream = fs.createReadStream(zipPath, { start: dataStart, end: dataEnd });
    try {
      if (found.compressionMethod === 8) {
        await pipeline(readStream, zlib.createInflateRaw(), fs.createWriteStream(tmpOut));
      } else if (found.compressionMethod === 0) {
        await pipeline(readStream, fs.createWriteStream(tmpOut));
      } else {
        throw new Error(`Unsupported ZIP compression method ${found.compressionMethod}`);
      }
      fs.renameSync(tmpOut, targetTxtPath);
    } catch (err) {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      throw err;
    }
  } finally {
    fs.closeSync(fd);
  }
}

async function ensureDataset() {
  if (fs.existsSync(DATA_FILE_PATH)) return;

  // Check if local input.zip exists alongside DATA_FILE_PATH
  const localZipPath = path.join(path.dirname(DATA_FILE_PATH), 'input.zip');
  if (fs.existsSync(localZipPath)) {
    console.log(`Found ${localZipPath}; extracting ${path.basename(DATA_FILE_PATH)} …`);
    await extractInputFromZip(localZipPath, DATA_FILE_PATH, path.basename(DATA_FILE_PATH));
    console.log('Extracted dataset from local input.zip successfully.');
    return;
  }

  const dataUrl = (process.env.DATA_URL || (IS_PROD ? DEFAULT_ZENODO_URL : '')).trim();
  if (!dataUrl) {
    throw new Error(
      `Dataset not found at ${DATA_FILE_PATH}. Download input.zip from https://zenodo.org/records/7532963 and extract input.txt, or set DATA_URL.`
    );
  }

  console.log(`Dataset not found locally; downloading from ${dataUrl} …`);
  fs.mkdirSync(path.dirname(DATA_FILE_PATH), { recursive: true });
  const res = await fetch(dataUrl, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download dataset from DATA_URL (HTTP ${res.status})`);
  }

  const urlPath = dataUrl.toLowerCase().split('?')[0];
  const isZip = urlPath.endsWith('.zip') || (res.headers.get('content-disposition') || '').toLowerCase().includes('.zip');
  const isGzip = !isZip && (urlPath.endsWith('.gz') || (res.headers.get('content-disposition') || '').toLowerCase().includes('.gz'));

  const nodeStream = Readable.fromWeb(res.body);
  if (isZip) {
    const tmpZip = `${DATA_FILE_PATH}.zip.tmp`;
    try {
      await pipeline(nodeStream, fs.createWriteStream(tmpZip));
      await extractInputFromZip(tmpZip, DATA_FILE_PATH, path.basename(DATA_FILE_PATH));
    } finally {
      if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
    }
  } else {
    const tmpPath = `${DATA_FILE_PATH}.tmp`;
    try {
      if (isGzip) {
        await pipeline(nodeStream, zlib.createGunzip(), fs.createWriteStream(tmpPath));
      } else {
        await pipeline(nodeStream, fs.createWriteStream(tmpPath));
      }
      fs.renameSync(tmpPath, DATA_FILE_PATH);
    } catch (err) {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      throw err;
    }
  }
  console.log('Dataset downloaded and prepared successfully.');
}

async function loadData() {
  await ensureDataset();
  console.log(`Loading ${DATA_FILE_PATH} …`);
  const rl = readline.createInterface({
    input: fs.createReadStream(DATA_FILE_PATH),
    crlfDelay: Infinity,
  });

  let first = true;
  for await (const line of rl) {
    const parts = line.split('\t');
    if (first) {
      featureNames = parts.slice(2, 1033).map(n => n.trim());
      first = false;
      continue;
    }
    if (parts.length < 1034) continue;

    const drug  = parts[0].trim();
    const cell  = parts[1].trim();
    const features = parts.slice(2, 1033).map(Number);
    const resp  = Number(parts[1033]);

    pairMap.set(`${drug}||${cell}`, features);
    actualResponses.set(`${drug}||${cell}`, resp);
    drugs.add(drug);
    cells.add(cell);

    if (!drugsForCellMap.has(cell)) drugsForCellMap.set(cell, new Set());
    drugsForCellMap.get(cell).add(drug);

    if (!cellsForDrugMap.has(drug)) cellsForDrugMap.set(drug, new Set());
    cellsForDrugMap.get(drug).add(cell);

    if (!drugResponses.has(drug)) drugResponses.set(drug, []);
    drugResponses.get(drug).push(resp);
  }

  // Compute per-drug Q25 / Q75 for sensitivity labelling and mean / std for Z-score calculation
  drugResponses.forEach((arr, drug) => {
    arr.sort((a, b) => a - b);
    const q25 = arr[Math.floor(arr.length * 0.25)];
    const q75 = arr[Math.floor(arr.length * 0.75)];

    const n = arr.length;
    const mean = arr.reduce((sum, v) => sum + v, 0) / (n || 1);
    const variance = arr.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / (n > 1 ? n - 1 : 1);
    const std = Math.sqrt(variance) || 1e-6;

    drugStats.set(drug, { mean, std });
    drugResponses.set(drug, { q25, q75, all: arr });
  });

  console.log(`Loaded ${pairMap.size} pairs, ${drugs.size} drugs, ${cells.size} cells.`);

  // Load metadata.csv
  if (fs.existsSync(META_FILE_PATH)) {
    console.log("Loading metadata.csv …");
    const metaRl = readline.createInterface({
      input: fs.createReadStream(META_FILE_PATH),
      crlfDelay: Infinity,
    });

    let isHeader = true;
    let idCol = -1, tissueCol = -1, typeCol = -1, nameCol = -1;

    for await (const line of metaRl) {
      const cols = line.split(',').map(c => c.replace(/"/g, '').trim());
      if (isHeader) {
        idCol      = cols.findIndex(c => c.toLowerCase() === 'model_id');
        tissueCol  = cols.findIndex(c => c.toLowerCase() === 'tissue');
        typeCol    = cols.findIndex(c => c.toLowerCase() === 'cancer_type');
        nameCol    = cols.findIndex(c => c.toLowerCase() === 'model_name');
        isHeader   = false;
        continue;
      }
      if (idCol !== -1 && cols[idCol]) {
        const id = cols[idCol];
        if (tissueCol !== -1 && cols[tissueCol]) tissueMap.set(id, cols[tissueCol]);
        if (typeCol   !== -1 && cols[typeCol])   cancerTypeMap.set(id, cols[typeCol]);
        if (nameCol   !== -1 && cols[nameCol])   modelNameMap.set(id, cols[nameCol]);
      }
    }
    console.log(`Metadata loaded: ${tissueMap.size} tissue entries.`);
  } else {
    console.warn("Warning: metadata.csv not found.");
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
// In PathDSP, target response is -log10(IC50).
// Higher response values denote lower IC50 (greater potency and higher sensitivity).
// Lower response values denote higher IC50 (cellular resistance).
function getSensitivityLabel(drug, ic50) {
  const t = drugResponses.get(drug);
  if (!t) return 'Unknown';
  if (ic50 >= t.q75) return 'Sensitive';
  if (ic50 <= t.q25) return 'Resistant';
  return 'Intermediate';
}

function cellMeta(cell) {
  return {
    tissue:      tissueMap.get(cell)     || 'Cancer',
    cancer_type: cancerTypeMap.get(cell) || '',
    model_name:  modelNameMap.get(cell)  || cell,
  };
}

function cleanFeatureName(rawName) {
  let type = 'Pathway';
  let name = rawName;
  if (rawName.startsWith('CHEM_'))             { type = 'Chemical';    name = rawName.replace('CHEM_', ''); }
  else if (rawName.startsWith('EXP_'))         { type = 'Expression';  name = rawName.replace('EXP_', ''); }
  else if (rawName.startsWith('MUT_'))         { type = 'Mutation';    name = rawName.replace('MUT_', ''); }
  else if (rawName.startsWith('CNV_'))         { type = 'Copy Number'; name = rawName.replace('CNV_', ''); }
  else if (rawName.startsWith('TARGETnNEIGHBOR_')) { type = 'Drug Target'; name = rawName.replace('TARGETnNEIGHBOR_', ''); }
  else if (rawName.startsWith('TARGET_'))      { type = 'Drug Target'; name = rawName.replace('TARGET_', ''); }
  name = name.replace(/_PATHWAY$/i, '').replace(/_/g, ' ').trim();
  return { name, type };
}

const PY_HOSTS = Array.from(new Set([
  process.env.PYTHON_SERVICE_URL,
  'http://127.0.0.1:8000',
  'http://localhost:8000',
  'http://127.0.0.1:8001',
  'http://localhost:8001',
].filter(Boolean).map(u => u.replace(/\/+$/, ''))));

async function callPython(path, body) {
  let lastErr = null;
  for (const host of PY_HOSTS) {
    try {
      const res = await fetch(`${host}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Python service error on ${path} (${res.status}): ${errText}`);
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Python model service is not running. Please start it with: cd model_service && python main.py (Error: ${lastErr?.message || 'connection failed'})`);
}

async function checkPythonHealth() {
  for (const host of PY_HOSTS) {
    try {
      const res = await fetch(`${host}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {}
  }
  return false;
}

// ─── API: metadata ────────────────────────────────────────────────────────────
app.get('/api/cells', (req, res) => {
  const data = [...cells].map(c => ({
    id:          c,
    tissue:      tissueMap.get(c)     || 'Cancer',
    cancer_type: cancerTypeMap.get(c) || '',
    model_name:  modelNameMap.get(c)  || c,
  })).sort((a, b) => a.id.localeCompare(b.id));
  res.json(data);
});

app.get('/api/drugs', (req, res) => res.json([...drugs].sort()));

app.get('/api/drugs-for-cell/:cell', (req, res) => {
  const cell = req.params.cell;
  const set = drugsForCellMap.get(cell);
  res.json(set ? [...set].sort() : []);
});

app.get('/api/cells-for-drug/:drug', (req, res) => {
  const drug = req.params.drug;
  const set = cellsForDrugMap.get(drug);
  res.json(set ? [...set].sort() : []);
});

app.get('/api/stats', async (req, res) => {
  const pyOnline = await checkPythonHealth();
  res.json({
    drugs: drugs.size,
    cells: cells.size,
    pairs: pairMap.size,
    python_online: pyOnline,
    mongodb_connected: Boolean(predictionsCol),
    mongodb_database: mongoDb ? mongoDb.databaseName : null,
  });
});

// ─── API: Authentication ─────────────────────────────────────────────────────
app.post('/api/auth/register', authLimiter, async (req, res) => {
  if (!usersCol) {
    return res.status(503).json({ error: 'Database service unavailable. Please ensure MongoDB is running.' });
  }

  const { name, email, password } = req.body;
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Full name is required.' });
  }
  if (!email || typeof email !== 'string' || !email.trim()) {
    return res.status(400).json({ error: 'Email address is required.' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const cleanEmail = email.toLowerCase().trim();
  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  if (!password || typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }

  try {
    const existing = await usersCol.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const doc = {
      name: name.trim(),
      email: cleanEmail,
      passwordHash,
      createdAt: new Date(),
      lastLogin: new Date(),
    };

    const result = await usersCol.insertOne(doc);
    const userId = result.insertedId.toString();

    const token = jwt.sign(
      { id: userId, email: doc.email, name: doc.name },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.cookie(COOKIE_NAME, token, getCookieOptions(req));
    res.status(201).json({
      message: 'Account registered successfully.',
      token,
      user: { id: userId, name: doc.name, email: doc.email },
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }
    res.status(500).json({ error: 'Failed to create account. Please try again.' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  if (!usersCol) {
    return res.status(503).json({ error: 'Database service unavailable. Please ensure MongoDB is running.' });
  }

  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const cleanEmail = String(email).toLowerCase().trim();

  try {
    const user = await usersCol.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    await usersCol.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } });

    const userId = user._id.toString();
    const token = jwt.sign(
      { id: userId, email: user.email, name: user.name },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.cookie(COOKIE_NAME, token, getCookieOptions(req));
    res.json({
      message: 'Logged in successfully.',
      token,
      user: { id: userId, name: user.name, email: user.email },
    });
  } catch (err) {
    res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  const { maxAge, ...clearOpts } = getCookieOptions(req);
  res.clearCookie(COOKIE_NAME, clearOpts);
  res.json({ message: 'Logged out successfully.' });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    if (usersCol) {
      let uId;
      try { uId = new ObjectId(req.user.id); } catch {}
      if (uId) {
        const user = await usersCol.findOne({ _id: uId });
        if (user) {
          return res.json({
            user: {
              id: user._id.toString(),
              name: user.name,
              email: user.email,
              createdAt: user.createdAt,
            },
          });
        }
      }
    }
    res.json({ user: { id: req.user.id, name: req.user.name, email: req.user.email } });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve profile.' });
  }
});

// In-memory concurrency guard to prevent duplicate predictions from concurrent/double-click requests
const pendingPredictions = new Map();

// ─── API: single prediction ───────────────────────────────────────────────────
app.post('/api/predict', requireAuth, async (req, res) => {
  const { drug, cell, requestId } = req.body;
  if (!drug || !cell) return res.status(400).json({ error: 'drug and cell are required' });
  const features = pairMap.get(`${drug}||${cell}`);
  if (!features) return res.status(404).json({ error: `Pair "${drug} | ${cell}" not found in dataset` });

  const flightKey = requestId
    ? `${req.user.id}||req||${requestId}`
    : `${req.user.id}||${drug}||${cell}`;

  if (pendingPredictions.has(flightKey)) {
    try {
      const sharedData = await pendingPredictions.get(flightKey);
      return res.json(sharedData);
    } catch (err) {
      return res.status(503).json({ error: err.message || 'Python model service is not running.' });
    }
  }

  const runPromise = (async () => {
    const data = await callPython('/predict_with_confidence', { features });
    data.sensitivity_label = getSensitivityLabel(drug, data.mean);
    data.actual_ic50       = actualResponses.get(`${drug}||${cell}`) ?? null;
    const t = drugResponses.get(drug);
    data.thresholds        = t ? { q25: t.q25, q75: t.q75 } : null;
    const dStats = drugStats.get(drug);
    data.z_score           = dStats && dStats.std > 0 ? (data.mean - dStats.mean) / dStats.std : null;
    data.drug_mean         = dStats?.mean ?? null;
    data.drug_std          = dStats?.std ?? null;
    data.meta              = cellMeta(cell);

    // Auto-save prediction to MongoDB associated with the authenticated user
    if (predictionsCol) {
      try {
        const estIC50uM = Math.pow(10, -data.mean);
        const record = {
          userId: req.user.id,
          userEmail: req.user.email,
          userName: req.user.name,
          type: 'single',
          analysisType: 'prediction',
          drug,
          cell,
          selectedDrugs: [drug],
          selectedCells: [cell],
          mean: data.mean,
          predicted_neg_log_ic50: data.mean,
          estimated_ic50_um: estIC50uM,
          actual_ic50: data.actual_ic50,
          z_score: data.z_score,
          sensitivity_label: data.sensitivity_label,
          uncertainty_level: data.uncertainty_level,
          uncertainty_label: data.uncertainty_label,
          std: data.std,
          lower_ci: data.lower_ci,
          upper_ci: data.upper_ci,
          residual: data.actual_ic50 != null ? Math.abs(data.mean - data.actual_ic50) : null,
          thresholds: data.thresholds,
          meta: data.meta,
          clientRequestId: requestId || null,
          timestamp: new Date(),
        };

        // Idempotency / deduplication guard:
        // 1) If clientRequestId matches an already stored record for this user, return it.
        // 2) Otherwise, block accidental rapid duplicates within 2000ms for the same user/drug/cell.
        let existing = null;
        if (requestId) {
          existing = await predictionsCol.findOne({
            userId: req.user.id,
            clientRequestId: requestId,
          });
        }
        if (!existing && !requestId) {
          const recentThreshold = new Date(Date.now() - 2000);
          existing = await predictionsCol.findOne({
            userId: req.user.id,
            drug,
            cell,
            type: 'single',
            timestamp: { $gte: recentThreshold },
          });
        }

        if (existing) {
          data._id = existing._id.toString();
        } else {
          const inserted = await predictionsCol.insertOne(record);
          data._id = inserted.insertedId.toString();
        }
      } catch (dbErr) {
        console.warn('[MongoDB] Auto-save warning:', dbErr.message);
      }
    }

    return data;
  })();

  pendingPredictions.set(flightKey, runPromise);
  try {
    const data = await runPromise;
    res.json(data);
  } catch (err) {
    res.status(503).json({ error: 'Python model service is not running. Start it with: cd model_service && python main.py' });
  } finally {
    pendingPredictions.delete(flightKey);
  }
});

// ─── API: SHAP explanation ────────────────────────────────────────────────────
app.post('/api/explain', requireAuth, async (req, res) => {
  const { drug, cell, limit = 100 } = req.body;
  if (!drug || !cell) return res.status(400).json({ error: 'drug and cell are required' });
  const features = pairMap.get(`${drug}||${cell}`);
  if (!features) return res.status(404).json({ error: 'Pair not found' });

  try {
    const data = await callPython('/explain', { features, limit });
    const enriched = data.top_features.map(item => {
      const rawName = featureNames[item.index] || `Feature_${item.index}`;
      const { name, type } = cleanFeatureName(rawName);
      return { name, type, raw_name: rawName, value: item.shap_value, index: item.index };
    });
    res.json({
      base_value:          data.base_value,
      predicted_value:     data.predicted_value,
      total_features:      data.total_features || featureNames.length || 1031,
      total_shap_sum:      data.total_shap_sum,
      top_shap_sum:        data.top_shap_sum,
      other_shap_sum:      data.other_shap_sum,
      additivity_residual: data.additivity_residual,
      features:            enriched,
    });
  } catch (err) {
    res.status(503).json({ error: 'Python model service is not running.' });
  }
});

// ─── API: rank drugs for a cell line (batch) ──────────────────────────────────
app.get('/api/rank/:cell', requireAuth, async (req, res) => {
  const cell       = req.params.cell;
  const limit      = parseInt(req.query.limit) || 10;
  const direction  = req.query.direction || 'sensitive'; // 'sensitive' | 'resistant'

  const pairs = [...pairMap.keys()].filter(k => k.endsWith(`||${cell}`));
  if (!pairs.length) return res.status(404).json({ error: 'No data for this cell line' });

  try {
    const featuresList = pairs.map(p => pairMap.get(p));
    const { predictions } = await callPython('/predict_batch', { features_list: featuresList });

    let results = pairs.map((p, i) => {
      const drug = p.split('||')[0];
      const ic50 = predictions[i];
      const stats = drugStats.get(drug) || { mean: 0, std: 1 };
      const z_score = stats.std > 0 ? (ic50 - stats.mean) / stats.std : 0;

      // Use consistent drug-specific Q25/Q75 thresholds from reference dataset
      const t = drugResponses.get(drug);
      const q25 = t?.q25;
      const q75 = t?.q75;
      const label = getSensitivityLabel(drug, ic50);

      return {
        drug,
        ic50,
        z_score,
        drug_mean:         stats.mean,
        drug_std:          stats.std,
        actual_ic50:       actualResponses.get(p) ?? null,
        sensitivity_label: label,
        thresholds:        (q25 != null && q75 != null) ? { q25, q75 } : null,
      };
    });

    // Direction 'sensitive': highest Z-score first (b - a)
    // Direction 'resistant': lowest Z-score first (a - b)
    results.sort((a, b) => direction === 'resistant' ? a.z_score - b.z_score : b.z_score - a.z_score);

    const topResults = results.slice(0, limit);
    res.json(topResults);
  } catch (err) {
    res.status(503).json({ error: 'Python model service is not running.' });
  }
});

// ─── API: rank cell lines for a drug (batch) ──────────────────────────────────
app.get('/api/rank-cells/:drug', requireAuth, async (req, res) => {
  const drug       = req.params.drug;
  const limit      = parseInt(req.query.limit) || 10;
  const direction  = req.query.direction || 'sensitive';

  const pairs = [...pairMap.keys()].filter(k => k.startsWith(`${drug}||`));
  if (!pairs.length) return res.status(404).json({ error: 'No data for this drug' });

  try {
    const featuresList = pairs.map(p => pairMap.get(p));
    const { predictions } = await callPython('/predict_batch', { features_list: featuresList });

    const t = drugResponses.get(drug);
    const sortedPreds = [...predictions].sort((a, b) => a - b);
    const q25 = t?.q25 ?? sortedPreds[Math.floor(sortedPreds.length * 0.25)];
    const q75 = t?.q75 ?? sortedPreds[Math.floor(sortedPreds.length * 0.75)];

    let results = pairs.map((p, i) => {
      const cell = p.split('||')[1];
      const ic50 = predictions[i];
      let label = 'Intermediate';
      // Higher response indicates greater sensitivity
      if (ic50 >= q75) label = 'Sensitive';
      else if (ic50 <= q25) label = 'Resistant';

      return {
        cell,
        ic50,
        actual_ic50: actualResponses.get(p) ?? null,
        sensitivity_label: label,
        thresholds: { q25, q75 },
        ...cellMeta(cell),
      };
    });

    // Direction 'sensitive': highest response first (b - a)
    // Direction 'resistant': lowest response first (a - b)
    results.sort((a, b) => direction === 'resistant' ? a.ic50 - b.ic50 : b.ic50 - a.ic50);

    const topResults = results.slice(0, limit);

    res.json(topResults);
  } catch (err) {
    res.status(503).json({ error: 'Python model service is not running.' });
  }
});

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  }));
  return results;
}

// ─── API: compare multiple drugs on one cell line ─────────────────────────────
app.post('/api/compare', requireAuth, async (req, res) => {
  const { cell, drugs: drugList } = req.body;
  if (!cell || !Array.isArray(drugList) || drugList.length < 1)
    return res.status(400).json({ error: 'cell and at least 1 drug required' });

  const valid = drugList.filter(d => pairMap.has(`${d}||${cell}`));
  if (!valid.length) return res.status(404).json({ error: 'No pairs found for given drugs/cell' });

  try {
    const featuresList = valid.map(d => pairMap.get(`${d}||${cell}`));

    // Bounded-concurrency MC Dropout inference (prevents CPU/RAM spikes on large selections)
    const results = await mapWithConcurrency(valid, 4, async (drug, i) => {
      const t = drugResponses.get(drug);
      const thresholds = t ? { q25: t.q25, q75: t.q75 } : null;
      try {
        const conf = await callPython('/predict_with_confidence', { features: featuresList[i] });
        return {
          drug,
          ...conf,
          sensitivity_label: getSensitivityLabel(drug, conf.mean),
          actual_ic50:       actualResponses.get(`${drug}||${cell}`) ?? null,
          thresholds,
        };
      } catch {
        // Fallback to single deterministic pass if MC call fails; otherwise mark partial failure
        try {
          const single = await callPython('/predict', { features: featuresList[i] });
          return {
            drug,
            mean:              single.predicted_log_ic50,
            std:               null,
            lower_ci:          null,
            upper_ci:          null,
            uncertainty_level: 'unknown',
            uncertainty_label: 'Unknown',
            sensitivity_label: getSensitivityLabel(drug, single.predicted_log_ic50),
            actual_ic50:       actualResponses.get(`${drug}||${cell}`) ?? null,
            thresholds,
          };
        } catch {
          return {
            drug,
            mean:              null,
            std:               null,
            lower_ci:          null,
            upper_ci:          null,
            uncertainty_level: 'unknown',
            uncertainty_label: 'Unknown',
            sensitivity_label: null,
            actual_ic50:       actualResponses.get(`${drug}||${cell}`) ?? null,
            thresholds,
            error:             true,
          };
        }
      }
    });

    if (results.length > 0 && results.every(r => r.error)) {
      return res.status(503).json({ error: 'Python model service is not running.' });
    }

    res.json(results);
  } catch (err) {
    res.status(503).json({ error: 'Python model service is not running.' });
  }
});

// ─── API: compare multiple cell lines for one drug ────────────────────────────
app.post('/api/compare-cells', requireAuth, async (req, res) => {
  const { drug, cells: cellList } = req.body;
  if (!drug || !Array.isArray(cellList) || cellList.length < 1)
    return res.status(400).json({ error: 'drug and at least 1 cell required' });

  const valid = cellList.filter(c => pairMap.has(`${drug}||${c}`));
  if (!valid.length) return res.status(404).json({ error: 'No pairs found' });

  try {
    const featuresList = valid.map(c => pairMap.get(`${drug}||${c}`));
    const t = drugResponses.get(drug);
    const thresholds = t ? { q25: t.q25, q75: t.q75 } : null;

    const results = await mapWithConcurrency(valid, 4, async (cell, i) => {
      try {
        const conf = await callPython('/predict_with_confidence', { features: featuresList[i] });
        return {
          cell,
          ...cellMeta(cell),
          ...conf,
          sensitivity_label: getSensitivityLabel(drug, conf.mean),
          actual_ic50: actualResponses.get(`${drug}||${cell}`) ?? null,
          thresholds,
        };
      } catch {
        return { cell, ...cellMeta(cell), error: true };
      }
    });

    if (results.length > 0 && results.every(r => r.error)) {
      return res.status(503).json({ error: 'Python model service is not running.' });
    }

    res.json(results);
  } catch (err) {
    res.status(503).json({ error: 'Python model service is not running.' });
  }
});

// ─── API: Prediction Explorer (search / filter / paginate) ───────────────────
app.get('/api/explorer', requireAuth, (req, res) => {
  const { search = '', tissue = '', drug: drugFilter = '', cell: cellFilter = '', page = 1, limit = 50 } = req.query;
  const pg  = Math.max(1, parseInt(page));
  const lim = Math.min(200, Math.max(1, parseInt(limit)));

  const searchLc  = search.toLowerCase();
  const tissueLc  = tissue.toLowerCase();
  const drugFLc   = drugFilter.toLowerCase();
  const cellFLc   = cellFilter.toLowerCase();

  let results = [];
  for (const [key, ] of pairMap) {
    const [d, c] = key.split('||');
    const meta   = {
      tissue:      tissueMap.get(c)     || 'Cancer',
      cancer_type: cancerTypeMap.get(c) || '',
      model_name:  modelNameMap.get(c)  || c,
    };
    const actual = actualResponses.get(key);

    // Filters
    if (drugFLc && !d.toLowerCase().includes(drugFLc)) continue;
    if (cellFLc && !c.toLowerCase().includes(cellFLc)) continue;
    if (tissueLc && !meta.tissue.toLowerCase().includes(tissueLc)) continue;
    if (searchLc && !d.toLowerCase().includes(searchLc) && !c.toLowerCase().includes(searchLc) &&
        !meta.tissue.toLowerCase().includes(searchLc) && !meta.model_name.toLowerCase().includes(searchLc)) continue;

    results.push({ drug: d, cell: c, actual_ic50: actual ?? null, ...meta });
  }

  const total = results.length;
  const start = (pg - 1) * lim;
  const slice = results.slice(start, start + lim);

  res.json({ total, dataset_total: pairMap.size, page: pg, limit: lim, results: slice });
});

// ─── API: distinct tissues for filter dropdowns ───────────────────────────────
app.get('/api/tissues', (req, res) => {
  const set = new Set();
  tissueMap.forEach(t => { if (t) set.add(t); });
  res.json([...set].sort());
});

function resolveUncertaintyFields(d) {
  if (d.std != null && !isNaN(d.std)) {
    if (d.std < 0.15) return { uncertainty_level: 'low', uncertainty_label: 'Stable' };
    if (d.std < 0.205) return { uncertainty_level: 'moderate', uncertainty_label: 'Moderately Stable' };
    return { uncertainty_level: 'high', uncertainty_label: 'Variable' };
  }
  const curLevel = String(d.uncertainty_level || '').toLowerCase();
  if (curLevel === 'low') return { uncertainty_level: 'low', uncertainty_label: 'Stable' };
  if (curLevel === 'moderate') return { uncertainty_level: 'moderate', uncertainty_label: 'Moderately Stable' };
  if (curLevel === 'high') return { uncertainty_level: 'high', uncertainty_label: 'Variable' };

  const legacy = String(d.confidence_label || '').toLowerCase();
  if (legacy.includes('high')) return { uncertainty_level: 'low', uncertainty_label: 'Stable' };
  if (legacy.includes('moderate')) return { uncertainty_level: 'moderate', uncertainty_label: 'Moderately Stable' };
  if (legacy.includes('low')) return { uncertainty_level: 'high', uncertainty_label: 'Variable' };
  return { uncertainty_level: null, uncertainty_label: null };
}

const VALID_ANALYSIS_TYPES = new Set([
  'prediction',
  'drug_ranking',
  'cell_ranking',
  'drug_comparison',
  'cell_comparison',
]);

function getAnalysisType(doc) {
  if (!doc) return 'prediction';
  if (VALID_ANALYSIS_TYPES.has(doc.analysisType)) return doc.analysisType;
  if (doc.type === 'comparison' || doc.comparison_meta) {
    return doc.comparison_meta?.mode === 'cells' ? 'cell_comparison' : 'drug_comparison';
  }
  if (doc.type === 'ranking' || doc.ranking_meta) {
    return doc.ranking_meta?.mode === 'cells' ? 'cell_ranking' : 'drug_ranking';
  }
  return 'prediction';
}

function getLegacyTypeForAnalysis(analysisType) {
  if (analysisType === 'drug_ranking' || analysisType === 'cell_ranking') return 'ranking';
  if (analysisType === 'drug_comparison' || analysisType === 'cell_comparison') return 'comparison';
  return 'single';
}

function serializeHistoryDoc(d) {
  const analysisType = getAnalysisType(d);
  const type = getLegacyTypeForAnalysis(analysisType);
  const meanVal = d.mean ?? d.predicted_neg_log_ic50 ?? null;
  const dStats = (analysisType === 'prediction' && d.drug) ? drugStats.get(d.drug) : null;
  const zScore = d.z_score ?? (analysisType === 'prediction' && dStats && meanVal != null && dStats.std > 0
    ? (meanVal - dStats.mean) / dStats.std
    : null);
  const unc = resolveUncertaintyFields(d);
  const tRef = (analysisType === 'prediction' && d.drug) ? drugResponses.get(d.drug) : null;
  const thresholds = (d.thresholds?.q25 != null && d.thresholds?.q75 != null)
    ? d.thresholds
    : (tRef ? { q25: tRef.q25, q75: tRef.q75 } : null);

  return {
    _id: d._id.toString(),
    userId: d.userId,
    type,
    analysisType,
    drug: d.drug ?? null,
    cell: d.cell ?? null,
    selectedDrugs: d.selectedDrugs ?? null,
    selectedCells: d.selectedCells ?? null,
    mean: meanVal,
    predicted_neg_log_ic50: d.predicted_neg_log_ic50 ?? d.mean ?? null,
    estimated_ic50_um: d.estimated_ic50_um ?? (meanVal != null ? Math.pow(10, -meanVal) : null),
    actual_ic50: d.actual_ic50 ?? null,
    z_score: zScore,
    drug_mean: d.drug_mean ?? dStats?.mean ?? null,
    drug_std: d.drug_std ?? dStats?.std ?? null,
    sensitivity_label: d.sensitivity_label ?? null,
    uncertainty_level: unc.uncertainty_level,
    uncertainty_label: unc.uncertainty_label,
    std: d.std ?? null,
    lower_ci: d.lower_ci ?? null,
    upper_ci: d.upper_ci ?? null,
    residual: d.residual ?? (d.actual_ic50 != null && meanVal != null ? Math.abs(meanVal - d.actual_ic50) : null),
    thresholds,
    meta: d.meta ?? null,
    shap: d.shap ?? null,
    ranking_meta: d.ranking_meta ?? null,
    comparison_meta: d.comparison_meta ?? null,
    timestamp: d.timestamp ? new Date(d.timestamp).getTime() : Date.now(),
  };
}

// ─── API: Prediction History (Personalized & Isolated by User) ─────────────
app.get('/api/history', requireAuth, async (req, res) => {
  if (!predictionsCol) {
    return res.json({ connected: false, source: 'fallback', history: [] });
  }
  try {
    // Strictly isolate by the authenticated user's ID
    const docs = await predictionsCol
      .find({ userId: req.user.id })
      .sort({ timestamp: -1 })
      .limit(200)
      .toArray();

    res.json({ connected: true, source: 'mongodb', history: docs.map(serializeHistoryDoc) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve prediction history', details: err.message });
  }
});

app.get('/api/history/:id', requireAuth, async (req, res) => {
  if (!predictionsCol) {
    return res.status(503).json({ error: 'Database service unavailable.' });
  }
  try {
    let qId;
    try {
      qId = new ObjectId(req.params.id);
    } catch {
      return res.status(400).json({ error: 'Invalid history record ID' });
    }
    const doc = await predictionsCol.findOne({ _id: qId, userId: req.user.id });
    if (!doc) {
      return res.status(404).json({ error: 'Record not found or unauthorized' });
    }
    res.json({ record: serializeHistoryDoc(doc) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve history record', details: err.message });
  }
});

app.patch('/api/history/:id/shap', requireAuth, async (req, res) => {
  if (!predictionsCol) {
    return res.json({ connected: false, updated: false });
  }
  try {
    let qId;
    try {
      qId = new ObjectId(req.params.id);
    } catch {
      return res.status(400).json({ error: 'Invalid history record ID' });
    }
    const shapPayload = req.body?.shap;
    if (!shapPayload || !Array.isArray(shapPayload.features)) {
      return res.status(400).json({ error: 'Valid shap payload is required' });
    }
    const result = await predictionsCol.updateOne(
      { _id: qId, userId: req.user.id },
      { $set: { shap: shapPayload } }
    );
    if (result.matchedCount === 0) {
      return res.status(404).json({ error: 'Record not found or unauthorized' });
    }
    res.json({ connected: true, updated: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update SHAP snapshot', details: err.message });
  }
});

app.post('/api/history', requireAuth, async (req, res) => {
  if (!predictionsCol) {
    return res.status(200).json({ connected: false, saved: false, message: 'MongoDB not connected, client storage in use.' });
  }
  try {
    const entry = req.body || {};
    const analysisType = getAnalysisType(entry);
    const legacyType = getLegacyTypeForAnalysis(analysisType);

    if (analysisType === 'prediction' && (!entry.drug || !entry.cell)) {
      return res.status(400).json({ error: 'drug and cell required for single prediction' });
    }
    if ((analysisType === 'drug_ranking' || analysisType === 'cell_ranking') && !entry.ranking_meta?.target) {
      return res.status(400).json({ error: 'ranking_meta.target required for ranking analysis' });
    }
    if ((analysisType === 'drug_comparison' || analysisType === 'cell_comparison') && !entry.comparison_meta?.target) {
      return res.status(400).json({ error: 'comparison_meta.target required for comparison analysis' });
    }

    const unc = resolveUncertaintyFields(entry);
    const requestId = entry.clientRequestId || null;
    const meanVal = entry.mean ?? entry.predicted_neg_log_ic50 ?? null;
    const doc = {
      userId: req.user.id,
      userEmail: req.user.email,
      userName: req.user.name,
      type: legacyType,
      analysisType,
      drug: entry.drug || null,
      cell: entry.cell || null,
      selectedDrugs: Array.isArray(entry.selectedDrugs) ? entry.selectedDrugs : (entry.drug ? [entry.drug] : []),
      selectedCells: Array.isArray(entry.selectedCells) ? entry.selectedCells : (entry.cell ? [entry.cell] : []),
      mean: meanVal,
      predicted_neg_log_ic50: entry.predicted_neg_log_ic50 ?? meanVal,
      estimated_ic50_um: entry.estimated_ic50_um ?? (meanVal != null ? Math.pow(10, -meanVal) : null),
      actual_ic50: entry.actual_ic50 ?? null,
      z_score: entry.z_score ?? null,
      drug_mean: entry.drug_mean ?? null,
      drug_std: entry.drug_std ?? null,
      sensitivity_label: entry.sensitivity_label ?? null,
      uncertainty_level: unc.uncertainty_level,
      uncertainty_label: unc.uncertainty_label,
      std: entry.std ?? null,
      lower_ci: entry.lower_ci ?? null,
      upper_ci: entry.upper_ci ?? null,
      residual: entry.residual ?? (entry.actual_ic50 != null && meanVal != null ? Math.abs(meanVal - entry.actual_ic50) : null),
      thresholds: entry.thresholds ?? null,
      meta: entry.meta ?? null,
      shap: entry.shap ?? null,
      ranking_meta: entry.ranking_meta ?? null,
      comparison_meta: entry.comparison_meta ?? null,
      clientRequestId: requestId,
      timestamp: entry.timestamp ? new Date(entry.timestamp) : new Date(),
    };

    // Idempotency / deduplication guard:
    // 1) Exact match on clientRequestId for this user
    if (requestId) {
      const idempExisting = await predictionsCol.findOne({ userId: req.user.id, clientRequestId: requestId });
      if (idempExisting) {
        return res.json({ connected: true, saved: true, id: idempExisting._id.toString(), duplicatePrevented: true });
      }
    } else {
      // 2) Fallback time-window deduplication within 3000ms for rapid double-submits
      const recentThreshold = new Date(Date.now() - 3000);
      const duplicateQuery = {
        userId: req.user.id,
        analysisType,
        timestamp: { $gte: recentThreshold },
      };
      if (analysisType === 'prediction') {
        duplicateQuery.drug = doc.drug;
        duplicateQuery.cell = doc.cell;
      } else if (legacyType === 'ranking' && doc.ranking_meta) {
        duplicateQuery['ranking_meta.target'] = doc.ranking_meta.target;
        duplicateQuery['ranking_meta.mode'] = doc.ranking_meta.mode;
        duplicateQuery['ranking_meta.direction'] = doc.ranking_meta.direction;
        duplicateQuery['ranking_meta.limit'] = doc.ranking_meta.limit;
      } else if (legacyType === 'comparison' && doc.comparison_meta) {
        duplicateQuery['comparison_meta.target'] = doc.comparison_meta.target;
        duplicateQuery['comparison_meta.mode'] = doc.comparison_meta.mode;
      }

      const existing = await predictionsCol.findOne(duplicateQuery);
      if (existing) {
        return res.json({ connected: true, saved: true, id: existing._id.toString(), duplicatePrevented: true });
      }
    }

    const result = await predictionsCol.insertOne(doc);
    res.json({ connected: true, saved: true, id: result.insertedId.toString() });
  } catch (err) {
    res.status(500).json({ error: 'Failed to write history to MongoDB', details: err.message });
  }
});

app.delete('/api/history', requireAuth, async (req, res) => {
  if (!predictionsCol) {
    return res.json({ connected: false, deleted: 0 });
  }
  try {
    // Only delete records belonging to this authenticated user
    const result = await predictionsCol.deleteMany({ userId: req.user.id });
    res.json({ connected: true, deleted: result.deletedCount });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete MongoDB history', details: err.message });
  }
});

app.delete('/api/history/:id', requireAuth, async (req, res) => {
  if (!predictionsCol) {
    return res.json({ connected: false, deleted: 0 });
  }
  try {
    let qId;
    try {
      qId = new ObjectId(req.params.id);
    } catch {
      return res.status(400).json({ error: 'Invalid prediction ID' });
    }

    // Ensure the record belongs to the requesting user
    const result = await predictionsCol.deleteOne({ _id: qId, userId: req.user.id });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Prediction not found or unauthorized' });
    }
    res.json({ connected: true, deleted: result.deletedCount });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete prediction item', details: err.message });
  }
});

// ─── Bootstrap ───────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
loadData().then(async () => {
  await initMongo();
  app.listen(PORT, () => console.log(`OncoPath Node server → http://localhost:${PORT}`));
});
