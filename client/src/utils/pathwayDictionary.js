/**
 * Biological annotation dictionary for PathDSP features.
 * Keys are partial feature names (case-insensitive match).
 */
export const PATHWAY_ANNOTATIONS = {
  'PI3K': {
    full: 'PI3K–AKT–mTOR Signalling',
    summary: 'Key survival and proliferation pathway. Hyperactivation is frequently observed in tumors and is often associated with altered sensitivity or resistance to targeted and cytotoxic agents.',
  },
  'MAPK': {
    full: 'MAPK / ERK Signalling',
    summary: 'Mitogenic signalling cascade downstream of receptor tyrosine kinases (e.g. EGFR, RAS), commonly altered in lung, colorectal, and melanoma models.',
  },
  'APOPTOSIS': {
    full: 'Apoptosis Pathway',
    summary: 'Programmed cell death regulation. Pathway defects are frequently associated with reduced cytotoxic sensitivity, while intact apoptotic signalling often correlates with drug responsiveness.',
  },
  'CELL_CYCLE': {
    full: 'Cell Cycle Regulation',
    summary: 'Regulates progression through G1/S and G2/M checkpoints. Alterations in checkpoint pathways are associated with differential sensitivity to antiproliferative agents.',
  },
  'TP53': {
    full: 'TP53 / p53 Tumour Suppressor',
    summary: 'Central DNA-damage response and apoptosis regulator. Loss or mutation of TP53 is often associated with altered apoptotic thresholds and resistance phenotypes.',
  },
  'BRCA': {
    full: 'BRCA1/2 DNA Repair',
    summary: 'Homologous recombination DNA repair genes; deficiency is classically associated with sensitivity to PARP inhibitors in synthetic-lethality models.',
  },
  'EGFR': {
    full: 'EGFR Receptor Signalling',
    summary: 'Epidermal growth factor receptor signalling; activating alterations are associated with response to EGFR-targeted tyrosine kinase inhibitors (e.g. erlotinib, gefitinib).',
  },
  'WNT': {
    full: 'WNT / β-Catenin Pathway',
    summary: 'Developmental signalling pathway; dysregulation is associated with cancer stem-like phenotypes and altered therapeutic response.',
  },
  'NOTCH': {
    full: 'NOTCH Signalling',
    summary: 'Regulates cell-fate determination; recurrently altered in several haematological and solid-tumour cell line models.',
  },
  'VEGF': {
    full: 'VEGF Angiogenesis',
    summary: 'Vascular endothelial growth factor signalling involved in angiogenesis and receptor tyrosine kinase pathway crosstalk.',
  },
  'JAK': {
    full: 'JAK–STAT Signalling',
    summary: 'Mediates cytokine and growth-factor signal transduction; frequently activated in haematological malignancy models.',
  },
  'PARP': {
    full: 'PARP-mediated DNA Repair',
    summary: 'Single-strand DNA repair pathway targeted by PARP inhibitors, particularly studied in homologous-recombination-deficient models.',
  },
  'ATM': {
    full: 'ATM / DNA Damage Response',
    summary: 'Sensor of DNA double-strand breaks that signals to p53 and cell-cycle checkpoint proteins.',
  },
  'CDK': {
    full: 'Cyclin-Dependent Kinase Activity',
    summary: 'Regulates G1→S and G2→M transitions; targeted by CDK4/6 and cell-cycle kinase inhibitors.',
  },
  'MYC': {
    full: 'MYC Transcription Factor',
    summary: 'Transcriptional regulator of cell growth and metabolism; elevated expression or amplification is observed across aggressive tumour models.',
  },
  'RAS': {
    full: 'RAS Oncogene Signalling',
    summary: 'Upstream GTPase activator of MAPK and PI3K cascades; frequently mutated across human cancer cell lines.',
  },
};

/**
 * Returns a human-readable annotation for a feature name, or null.
 * @param {string} featureName
 * @returns {{ full: string, summary: string } | null}
 */
export function getPathwayAnnotation(featureName) {
  if (!featureName) return null;
  const upper = featureName.toUpperCase();
  for (const [key, val] of Object.entries(PATHWAY_ANNOTATIONS)) {
    if (upper.includes(key)) return val;
  }
  return null;
}

export const GLOSSARY_TERMS = [
  {
    category: 'Pharmacology',
    term: 'IC50',
    definition: 'The concentration of a drug required to inhibit a biological response by 50%. Lower IC50 = higher cell sensitivity; higher IC50 = lower sensitivity (resistance).',
  },
  {
    category: 'Pharmacology',
    term: 'Log-IC50',
    definition: 'In PathDSP, the target is −log₁₀(IC₅₀ in µM). Because of the negative sign, higher values correspond to smaller IC₅₀ values (greater drug potency and cellular sensitivity).',
  },
  {
    category: 'Pharmacology',
    term: 'Sensitive',
    definition: 'Cells whose predicted response −log₁₀(IC₅₀) falls in the top quartile (≥ Q75) of all tested responses for that compound. The cancer is responsive at low drug concentrations.',
  },
  {
    category: 'Pharmacology',
    term: 'Resistant',
    definition: 'Cells whose predicted response −log₁₀(IC₅₀) falls in the bottom quartile (≤ Q25). The cancer requires elevated drug concentrations for 50% inhibition, indicating cellular resistance.',
  },
  {
    category: 'Deep Learning',
    term: 'FNN',
    definition: 'Feedforward Neural Network. The PathDSP model architecture consists of 4 hidden layers (1000, 800, 500, 100 units) with ELU activations and 0.1 dropout.',
  },
  {
    category: 'Deep Learning',
    term: 'MC-Dropout',
    definition: 'Monte-Carlo Dropout. Dropout (p=0.10) is kept active during inference; running 30 forward passes produces a distribution from which mean and sample standard deviation are calculated to estimate epistemic model uncertainty. Low model uncertainty reflects prediction stability, not guaranteed accuracy.',
  },
  {
    category: 'Deep Learning',
    term: 'Approximate Uncertainty Interval',
    definition: 'The approximate interval [μ − 1.96σ, μ + 1.96σ] derived from the 30 stochastic MC-Dropout passes. It estimates model spread under a Gaussian approximation and is not a clinically validated confidence interval.',
  },
  {
    category: 'Explainability',
    term: 'SHAP',
    definition: 'SHapley Additive exPlanations. A game-theory-based method that attributes deterministic model inference f(x) to each of the 1,031 input features, satisfying local accuracy: E[f(x)] + Σφᵢ = f(x).',
  },
  {
    category: 'Explainability',
    term: 'Base Value E[f(x)]',
    definition: 'The average model output over the SHAP background dataset. This is the starting point of the waterfall chart; individual feature contributions are added on top of it.',
  },
  {
    category: 'Explainability',
    term: 'SHAP Waterfall',
    definition: 'A chart showing cumulative feature contributions from the base value to the final prediction. Each bar extends the running total by one feature\'s SHAP value.',
  },
  {
    category: 'Genomics',
    term: 'ssGSEA',
    definition: 'Single-sample Gene Set Enrichment Analysis. Computes per-sample pathway enrichment scores by ranking all genes and projecting them onto a gene set. PathDSP uses ssGSEA EXP scores as features.',
  },
  {
    category: 'Genomics',
    term: 'CNV',
    definition: 'Copy Number Variation. Genomic regions where the number of gene copies differs from the diploid norm (2 copies). Amplifications and deletions are captured as CNV features.',
  },
  {
    category: 'Genomics',
    term: 'Mutation (MUT)',
    definition: 'A binary indicator of whether a somatic point mutation exists in a specific gene for a given cell line, based on GDSC / COSMIC data.',
  },
  {
    category: 'Genomics',
    term: 'Drug Target Proximity',
    definition: 'Graph-based scores quantifying how close each gene (pathway) is to the drug\'s known molecular targets in the protein–protein interaction network.',
  },
  {
    category: 'Dataset',
    term: 'GDSC',
    definition: 'Genomics of Drug Sensitivity in Cancer. A large-scale pharmacogenomics database providing IC50 measurements for hundreds of drugs across hundreds of cancer cell lines.',
  },
  {
    category: 'Dataset',
    term: 'Cell Line',
    definition: 'An in-vitro cancer cell population propagated indefinitely. GDSC covers >1,000 human cancer cell lines from 30+ tissue types.',
  },
];

