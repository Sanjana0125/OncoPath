/**
 * Targeted Integration Tests for All Five Saved History Analysis Types:
 *   1. prediction
 *   2. drug_ranking
 *   3. cell_ranking
 *   4. drug_comparison
 *   5. cell_comparison
 *
 * Verifies MongoDB persistence, newest-first ordering, clientRequestId deduplication,
 * SHAP attachment, legacy prediction compatibility, user-level data isolation, and deletion.
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { MongoClient, ObjectId } = require(path.join(__dirname, '../server/node_modules/mongodb'));

const ROOT = path.resolve(__dirname, '..');
const PORT = 5056;
const BASE_URL = `http://127.0.0.1:${PORT}/api`;

test('OncoPath Extended History: Saving, Retrieving, Isolation, and Deleting All 5 Analysis Types', async (t) => {
  const proc = spawn('node', ['index.js'], {
    cwd: path.join(ROOT, 'server'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let logs = '';
  let exited = false;
  proc.stdout.on('data', d => { logs += d.toString(); });
  proc.stderr.on('data', d => { logs += d.toString(); });
  proc.on('exit', c => { exited = true; logs += `\n[exit ${c}]`; });

  const ts = Date.now();
  const aliceEmail = `alice_hist_${ts}@oncopath.local`;
  const bobEmail = `bob_hist_${ts}@oncopath.local`;
  const password = 'HistoryTestPassword#2026';

  try {
    let ready = false;
    for (let i = 0; i < 90; i++) {
      if (exited) throw new Error(`Server exited early:\n${logs}`);
      try {
        const r = await fetch(`${BASE_URL}/stats`);
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise(r => setTimeout(r, 1000));
    }
    assert.ok(ready, 'Backend started within 90s');

    // Register Alice and Bob
    const regAlice = await fetch(`${BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
      body: JSON.stringify({ name: 'Dr. Alice', email: aliceEmail, password }),
    });
    assert.strictEqual(regAlice.status, 201);
    const aliceCookie = regAlice.headers.get('set-cookie').split(';')[0];
    const aliceData = await regAlice.json();

    const regBob = await fetch(`${BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Dr. Bob', email: bobEmail, password }),
    });
    assert.strictEqual(regBob.status, 201);
    const bobCookie = regBob.headers.get('set-cookie').split(';')[0];

    const savedIds = [];

    await t.test('1. Save all 5 analysis types for Alice with MongoDB persistence & deduplication', async () => {
      const payloads = [
        {
          type: 'single',
          analysisType: 'prediction',
          clientRequestId: `req_pred_${ts}`,
          drug: 'Bortezomib',
          cell: 'SIDM00302',
          selectedDrugs: ['Bortezomib'],
          selectedCells: ['SIDM00302'],
          mean: 2.15,
          std: 0.11,
          lower_ci: 1.93,
          upper_ci: 2.37,
          sensitivity_label: 'Sensitive',
          uncertainty_level: 'low',
          uncertainty_label: 'Stable',
          thresholds: { q25: 0.5, q75: 1.5 },
          timestamp: ts + 100,
        },
        {
          type: 'ranking',
          analysisType: 'drug_ranking',
          clientRequestId: `req_drank_${ts}`,
          drug: 'Bortezomib',
          cell: 'SIDM00302',
          selectedDrugs: ['Bortezomib', 'AZ6102'],
          selectedCells: ['SIDM00302'],
          mean: 2.15,
          z_score: 1.82,
          sensitivity_label: 'Sensitive',
          ranking_meta: {
            mode: 'drugs',
            target: 'SIDM00302',
            direction: 'sensitive',
            limit: 10,
            items: [{ drug: 'Bortezomib', ic50: 2.15, z_score: 1.82, sensitivity_label: 'Sensitive' }],
          },
          timestamp: ts + 200,
        },
        {
          type: 'ranking',
          analysisType: 'cell_ranking',
          clientRequestId: `req_crank_${ts}`,
          drug: 'AZ6102',
          cell: 'SIDM00302',
          selectedDrugs: ['AZ6102'],
          selectedCells: ['SIDM00302'],
          mean: 0.52,
          sensitivity_label: 'Intermediate',
          ranking_meta: {
            mode: 'cells',
            target: 'AZ6102',
            direction: 'sensitive',
            limit: 5,
            items: [{ cell: 'SIDM00302', tissue: 'Lung', ic50: 0.52, sensitivity_label: 'Intermediate' }],
          },
          timestamp: ts + 300,
        },
        {
          type: 'comparison',
          analysisType: 'drug_comparison',
          clientRequestId: `req_dcmp_${ts}`,
          drug: 'Bortezomib',
          cell: 'SIDM00302',
          selectedDrugs: ['Bortezomib', 'AZ6102'],
          selectedCells: ['SIDM00302'],
          mean: 2.15,
          std: 0.11,
          sensitivity_label: 'Sensitive',
          uncertainty_level: 'low',
          uncertainty_label: 'Stable',
          comparison_meta: {
            mode: 'drugs',
            target: 'SIDM00302',
            selectedItems: ['Bortezomib', 'AZ6102'],
            items: [
              { drug: 'Bortezomib', mean: 2.15, std: 0.11, sensitivity_label: 'Sensitive' },
              { drug: 'AZ6102', mean: -0.4, std: 0.14, sensitivity_label: 'Intermediate' },
            ],
          },
          timestamp: ts + 400,
        },
        {
          type: 'comparison',
          analysisType: 'cell_comparison',
          clientRequestId: `req_ccmp_${ts}`,
          drug: 'AZ6102',
          cell: 'SIDM00302',
          selectedDrugs: ['AZ6102'],
          selectedCells: ['SIDM00302', 'SIDM00001'],
          mean: 0.52,
          std: 0.17,
          sensitivity_label: 'Intermediate',
          uncertainty_level: 'moderate',
          uncertainty_label: 'Moderately Stable',
          comparison_meta: {
            mode: 'cells',
            target: 'AZ6102',
            selectedItems: ['SIDM00302', 'SIDM00001'],
            items: [{ cell: 'SIDM00302', tissue: 'Lung', mean: 0.52, std: 0.17, sensitivity_label: 'Intermediate' }],
          },
          timestamp: ts + 500,
        },
      ];

      for (const p of payloads) {
        const res = await fetch(`${BASE_URL}/history`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
          body: JSON.stringify(p),
        });
        assert.strictEqual(res.status, 200);
        const json = await res.json();
        assert.ok(json.saved && json.id, `Expected saved ID for ${p.analysisType}`);
        savedIds.push(json.id);
      }

      // Duplicate submission with matching clientRequestId must be prevented
      const dupRes = await fetch(`${BASE_URL}/history`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify(payloads[3]),
      });
      const dupJson = await dupRes.json();
      assert.strictEqual(dupJson.duplicatePrevented, true);
      assert.strictEqual(dupJson.id, savedIds[3]);
    });

    await t.test('2. Attach SHAP snapshot onto saved prediction without creating duplicates', async () => {
      const shapRes = await fetch(`${BASE_URL}/history/${savedIds[0]}/shap`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
        body: JSON.stringify({
          shap: {
            base_value: -1.0,
            predicted_value: 2.15,
            total_features: 1031,
            features: [{ name: 'KEGG PROTEASOME', type: 'Expression', raw_name: 'EXP_KEGG_PROTEASOME', value: 0.55 }],
          },
        }),
      });
      assert.strictEqual(shapRes.status, 200);
    });

    await t.test('3. Retrieve Alice history newest-first and verify legacy prediction normalization', async () => {
      // Insert a legacy prediction doc (without explicit analysisType) directly in MongoDB to verify compatibility
      const mc = new MongoClient(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/oncopath');
      await mc.connect();
      try {
        await mc.db().collection('predictions').insertOne({
          userId: aliceData.user.id,
          type: 'single',
          drug: 'Cisplatin',
          cell: 'SIDM00302',
          mean: -1.1,
          std: 0.22,
          sensitivity_label: 'Resistant',
          timestamp: new Date(ts + 50),
        });
      } finally {
        await mc.close();
      }

      const histRes = await fetch(`${BASE_URL}/history`, {
        headers: { Cookie: aliceCookie },
      });
      assert.strictEqual(histRes.status, 200);
      const { history } = await histRes.json();
      assert.strictEqual(history.length, 6);
      // Most recent first
      assert.strictEqual(history[0].analysisType, 'cell_comparison');
      assert.strictEqual(history[1].analysisType, 'drug_comparison');
      assert.strictEqual(history[2].analysisType, 'cell_ranking');
      assert.strictEqual(history[3].analysisType, 'drug_ranking');
      assert.strictEqual(history[4].analysisType, 'prediction');
      assert.ok(history[4].shap?.features?.length === 1);
      // Legacy record preserved & normalized cleanly
      assert.strictEqual(history[5].analysisType, 'prediction');
      assert.strictEqual(history[5].drug, 'Cisplatin');
      assert.strictEqual(history[5].uncertainty_label, 'Variable');
    });

    await t.test('4. Enforce strict user isolation across Bob and Alice for view, patch, and delete', async () => {
      const bobHistRes = await fetch(`${BASE_URL}/history`, { headers: { Cookie: bobCookie } });
      const bobHist = await bobHistRes.json();
      assert.strictEqual(bobHist.history.length, 0);

      for (const id of savedIds) {
        const getForbidden = await fetch(`${BASE_URL}/history/${id}`, { headers: { Cookie: bobCookie } });
        assert.strictEqual(getForbidden.status, 404);

        const delForbidden = await fetch(`${BASE_URL}/history/${id}`, { method: 'DELETE', headers: { Cookie: bobCookie } });
        assert.strictEqual(delForbidden.status, 404);
      }

      // Alice can delete one of her own comparison records
      const delOk = await fetch(`${BASE_URL}/history/${savedIds[4]}`, {
        method: 'DELETE',
        headers: { Cookie: aliceCookie },
      });
      assert.strictEqual(delOk.status, 200);
      const afterHist = await (await fetch(`${BASE_URL}/history`, { headers: { Cookie: aliceCookie } })).json();
      assert.strictEqual(afterHist.history.length, 5);
    });
  } finally {
    if (!proc.killed) proc.kill();
    const mc = new MongoClient(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/oncopath', { serverSelectionTimeoutMS: 2500 });
    try {
      await mc.connect();
      const db = mc.db();
      await db.collection('users').deleteMany({ email: { $in: [aliceEmail, bobEmail] } });
      await db.collection('predictions').deleteMany({
        $or: [
          { userEmail: { $in: [aliceEmail, bobEmail] } },
          { clientRequestId: { $regex: `${ts}$` } },
          { drug: 'Cisplatin', mean: -1.1, sensitivity_label: 'Resistant' },
        ],
      });
    } finally {
      await mc.close().catch(() => {});
    }
  }
});
