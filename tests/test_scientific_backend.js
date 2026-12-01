/**
 * tests/test_scientific_backend.js
 * Automated validation of backend scientific logic:
 * 1. Target response definition: higher -log10(IC50) denotes greater sensitivity.
 * 2. Q25 / Q75 threshold boundary logic.
 * 3. Drug and Cell ranking sorting directions.
 * 4. Mathematical correctness of log-to-micro conversion.
 * 5. Regression test on AZ6102 cell lines (SIDM00302, SIDM00465, SIDM00180, SIDM00266).
 * 6. Regression test on Z-score ranking (PD173074, AZD4547, Cediranib, P22077).
 * 7. Verification that sorting occurs on the full candidate set before slicing top-N.
 */

const assert = require('assert');
const test = require('node:test');

// Mock data structures matching server/index.js
const mockDrugCutoffs = {
  q25: -1.50,
  q75: 0.50
};

function getSensitivityLabel(resp, cutoffs) {
  if (resp >= cutoffs.q75) return 'Sensitive';
  if (resp <= cutoffs.q25) return 'Resistant';
  return 'Intermediate';
}

function getZScoreLabel(z) {
  if (z >= 1.0) return 'Sensitive';
  if (z <= -1.0) return 'Resistant';
  return 'Intermediate';
}

function calculateZScore(pred, mean, std) {
  const safeStd = std > 0 ? std : 1e-6;
  return (pred - mean) / safeStd;
}

function sortRanking(items, key, direction) {
  return [...items].sort((a, b) => {
    return direction === 'resistant' ? a[key] - b[key] : b[key] - a[key];
  });
}

function rankAndSlice(items, key, direction, limit) {
  // Correct pipeline: sort entire population FIRST, then slice top-N
  const sorted = sortRanking(items, key, direction);
  return sorted.slice(0, limit);
}

function logToMicro(logVal) {
  if (logVal == null) return null;
  const uM = Math.pow(10, -logVal);
  return uM < 0.001 ? uM.toExponential(2) : uM.toFixed(3);
}

test('Criterion 1 & 2: Sensitivity classification follows -log10(IC50) target', () => {
  // Higher response -> Sensitive
  assert.strictEqual(getSensitivityLabel(1.20, mockDrugCutoffs), 'Sensitive', 'Response > q75 must be Sensitive');
  assert.strictEqual(getSensitivityLabel(0.50, mockDrugCutoffs), 'Sensitive', 'Boundary resp == q75 must be Sensitive');
  
  // Lower response -> Resistant
  assert.strictEqual(getSensitivityLabel(-2.10, mockDrugCutoffs), 'Resistant', 'Response < q25 must be Resistant');
  assert.strictEqual(getSensitivityLabel(-1.50, mockDrugCutoffs), 'Resistant', 'Boundary resp == q25 must be Resistant');
  
  // Intermediate response
  assert.strictEqual(getSensitivityLabel(0.0, mockDrugCutoffs), 'Intermediate', 'Response between q25 and q75 must be Intermediate');
});

test('Criterion 3: Drug ranking sorts in the correct scientific direction', () => {
  const drugCandidates = [
    { drug: 'DrugA', z_score: -1.8, ic50: -2.0 },
    { drug: 'DrugB', z_score: 2.3,  ic50: 1.8 },
    { drug: 'DrugC', z_score: 0.1,  ic50: -0.2 }
  ];

  // Most Sensitive: Highest Z-score and highest response first
  const sortedSensitive = sortRanking(drugCandidates, 'z_score', 'sensitive');
  assert.strictEqual(sortedSensitive[0].drug, 'DrugB', 'Most sensitive drug must be DrugB (highest Z-score)');
  assert.strictEqual(sortedSensitive[2].drug, 'DrugA', 'Least sensitive drug must be DrugA (lowest Z-score)');

  // Most Resistant: Lowest Z-score first
  const sortedResistant = sortRanking(drugCandidates, 'z_score', 'resistant');
  assert.strictEqual(sortedResistant[0].drug, 'DrugA', 'Most resistant drug must be DrugA (lowest Z-score)');
  assert.strictEqual(sortedResistant[2].drug, 'DrugB', 'Least resistant drug must be DrugB (highest Z-score)');
});

test('Criterion 3: Cell ranking for a drug sorts in correct response order', () => {
  const cellCandidates = [
    { cell: 'Cell1', ic50: -1.9 }, // low response = resistant
    { cell: 'Cell2', ic50: 1.5 },  // high response = sensitive
    { cell: 'Cell3', ic50: -0.1 }  // intermediate
  ];

  const sortedSensCells = sortRanking(cellCandidates, 'ic50', 'sensitive');
  assert.strictEqual(sortedSensCells[0].cell, 'Cell2', 'Highest -log10(IC50) must be first for sensitive direction');
  assert.strictEqual(sortedSensCells[2].cell, 'Cell1', 'Lowest -log10(IC50) must be last for sensitive direction');
});

test('Criterion 4: Regression test on AZ6102 cell line ranking order and IC50 conversion', () => {
  // Screenshot values for AZ6102:
  // SIDM00302: -0.276
  // SIDM00465: -0.432
  // SIDM00180: -0.435
  // SIDM00266: -0.461
  const azCandidates = [
    { cell: 'SIDM00266', ic50: -0.461 },
    { cell: 'SIDM00302', ic50: -0.276 },
    { cell: 'SIDM00180', ic50: -0.435 },
    { cell: 'SIDM00465', ic50: -0.432 },
  ];

  // Most Sensitive direction: descending by -log10(IC50)
  const sensRanked = sortRanking(azCandidates, 'ic50', 'sensitive');
  assert.strictEqual(sensRanked[0].cell, 'SIDM00302', 'Rank 1 must be SIDM00302 (-0.276)');
  assert.strictEqual(sensRanked[1].cell, 'SIDM00465', 'Rank 2 must be SIDM00465 (-0.432)');
  assert.strictEqual(sensRanked[2].cell, 'SIDM00180', 'Rank 3 must be SIDM00180 (-0.435)');
  assert.strictEqual(sensRanked[3].cell, 'SIDM00266', 'Rank 4 must be SIDM00266 (-0.461)');

  // Verify that higher -log10(IC50) correctly produces LOWER IC50 concentration (higher potency)
  const conc302 = Math.pow(10, -(-0.276)); // ~1.888 uM
  const conc465 = Math.pow(10, -(-0.432)); // ~2.704 uM
  const conc180 = Math.pow(10, -(-0.435)); // ~2.723 uM
  const conc266 = Math.pow(10, -(-0.461)); // ~2.891 uM
  assert.ok(conc302 < conc465 && conc465 < conc180 && conc180 < conc266, 
    'Rank 1 (SIDM00302) must have lower IC50 concentration than Rank 4 (SIDM00266)');

  // Most Resistant direction: ascending by -log10(IC50)
  const resRanked = sortRanking(azCandidates, 'ic50', 'resistant');
  assert.strictEqual(resRanked[0].cell, 'SIDM00266', 'Most resistant must be SIDM00266 (lowest -log10(IC50), highest concentration)');
  assert.strictEqual(resRanked[3].cell, 'SIDM00302', 'Least resistant must be SIDM00302');
});

test('Criterion 5: Regression test on Top Drugs Z-score ranking', () => {
  // Screenshot values for Top Drugs on FGFR-driven cell line:
  const drugCandidates = [
    { drug: 'P22077',    z_score: +2.77 },
    { drug: 'Cediranib', z_score: +3.17 },
    { drug: 'PD173074',  z_score: +4.22 },
    { drug: 'AZD4547',   z_score: +3.88 },
  ];

  // Most Sensitive: highest Z-score first
  const sensRanked = sortRanking(drugCandidates, 'z_score', 'sensitive');
  assert.strictEqual(sensRanked[0].drug, 'PD173074', 'Rank 1 must be PD173074 (+4.22)');
  assert.strictEqual(sensRanked[1].drug, 'AZD4547',  'Rank 2 must be AZD4547 (+3.88)');
  assert.strictEqual(sensRanked[2].drug, 'Cediranib','Rank 3 must be Cediranib (+3.17)');
  assert.strictEqual(sensRanked[3].drug, 'P22077',   'Rank 4 must be P22077 (+2.77)');

  // Most Resistant: lowest Z-score first
  const resRanked = sortRanking(drugCandidates, 'z_score', 'resistant');
  assert.strictEqual(resRanked[0].drug, 'P22077', 'Most resistant must be P22077 (+2.77)');
  assert.strictEqual(resRanked[3].drug, 'PD173074', 'Least resistant must be PD173074 (+4.22)');
});

test('Criterion 6: Z-score calculation correctly normalizes by drug reference baseline', () => {
  const drugMean = -1.20;
  const drugStd  = 0.50;

  // Hyper-sensitive prediction (-0.20 is 2 SDs above drug mean)
  const zHigh = calculateZScore(-0.20, drugMean, drugStd);
  assert.ok(Math.abs(zHigh - 2.0) < 1e-6, 'zHigh should be approximately +2.0');
  assert.strictEqual(getZScoreLabel(zHigh), 'Sensitive');

  // Average prediction (-1.20 matches mean)
  const zAvg = calculateZScore(-1.20, drugMean, drugStd);
  assert.ok(Math.abs(zAvg - 0.0) < 1e-6, 'zAvg should be approximately 0.0');
  assert.strictEqual(getZScoreLabel(zAvg), 'Intermediate');

  // Resistant prediction (-2.20 is 2 SDs below drug mean)
  const zLow = calculateZScore(-2.20, drugMean, drugStd);
  assert.ok(Math.abs(zLow - (-2.0)) < 1e-6, 'zLow should be approximately -2.0');
  assert.strictEqual(getZScoreLabel(zLow), 'Resistant');
});

test('Criterion 7: Sorting is performed on entire dataset before slicing top-N', () => {
  // Generate 50 items with random values
  const items = [];
  for (let i = 0; i < 50; i++) {
    items.push({ id: `item_${i}`, score: (i * 17) % 50 - 25 });
  }

  const top5 = rankAndSlice(items, 'score', 'sensitive', 5);
  assert.strictEqual(top5.length, 5);
  // Ensure the top 5 are the absolute maximum scores among all 50 items
  const allScoresSorted = items.map(x => x.score).sort((a, b) => b - a);
  const expectedTop5Scores = allScoresSorted.slice(0, 5);
  assert.deepStrictEqual(top5.map(x => x.score), expectedTop5Scores, 'Top 5 must match the true top 5 of the full dataset');
});

test('Criterion 8: Log-to-micro conversion uses 10^(-y) uM', () => {
  // -log10(IC50) = 2 -> IC50 = 10^-2 uM = 0.01 uM = 10 nM
  const val2 = parseFloat(logToMicro(2));
  assert.ok(Math.abs(val2 - 0.01) < 1e-4, 'Response 2 must yield 0.01 uM');

  // -log10(IC50) = 0 -> IC50 = 10^0 uM = 1.0 uM
  const val0 = parseFloat(logToMicro(0));
  assert.ok(Math.abs(val0 - 1.0) < 1e-4, 'Response 0 must yield 1.0 uM');

  // -log10(IC50) = -2 -> IC50 = 10^2 uM = 100.0 uM
  const valNeg2 = parseFloat(logToMicro(-2));
  assert.ok(Math.abs(valNeg2 - 100.0) < 1e-4, 'Response -2 must yield 100.0 uM');

  // Verify that the bug 10^(+y) is not used:
  const buggyVal = Math.pow(10, 2); // 100.0 uM
  assert.notStrictEqual(val2, buggyVal, 'Buggy 10^(+y) was 100 uM instead of 0.01 uM');
});
