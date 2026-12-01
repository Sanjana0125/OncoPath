import { render, screen, fireEvent } from '@testing-library/react';
import App from './App';
import AuthView from './views/AuthView';
import HomeView from './views/HomeView';
import CommandCenterView from './views/CommandCenterView';
import PredictionView from './views/PredictionView';
import RankingView from './views/RankingView';
import CompareView from './views/CompareView';
import ExplorerView from './views/ExplorerView';
import ResultsView from './views/ResultsView';
import GlossaryView from './views/GlossaryView';
import ShapChart from './components/ShapChart';
import {
  appendHistory,
  checkThresholdOverlap,
  formatMicroMolar,
  getUncertaintyInfo,
  logToMicro,
  responseToIC50,
} from './utils/api';

describe('OncoPath App, Views, and Scientific Utilities', () => {
  const mockUser = { id: 'u1', name: 'Dr. Test', email: 'test@oncopath.org' };
  const mockDrugs = ['Bortezomib', 'AZ6102'];
  const mockCells = [{ id: 'SIDM00302', tissue: 'Haematopoietic and Lymphoid', model_name: 'KMS-11' }];

  test('renders OncoPath AuthView cleanly with no guest access', () => {
    render(<App />);
    const brandElements = screen.getAllByText(/OncoPath/i);
    expect(brandElements.length).toBeGreaterThan(0);
    expect(brandElements[0]).toBeInTheDocument();
  });

  test('AuthView renders Sign In and Create Account toggle cleanly', () => {
    render(<AuthView onLoginSuccess={() => { }} />);
    expect(screen.getByText(/Explainable Drug Sensitivity Prediction/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign In to Platform/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Create Account/i }));
    expect(screen.getByRole('button', { name: /Register & Enter Platform/i })).toBeInTheDocument();
  });

  test('HomeView has zero cards referencing removed Pathway Enrichment page', () => {
    render(<HomeView onNavigate={() => { }} user={mockUser} />);
    expect(screen.queryByRole('heading', { level: 3, name: /Pathway Enrichment/i })).toBeNull();
    expect(screen.getByText(/Model Info & Glossary/i)).toBeInTheDocument();
  });

  test('CommandCenterView safely renders even when history contains a ranking batch', () => {
    const historyWithRanking = [{ _id: 'r1', type: 'ranking', drug: 'Bortezomib', sensitivity_label: 'Sensitive', timestamp: Date.now() }];
    render(<CommandCenterView history={historyWithRanking} stats={{ drugs: 144, cells: 319, pairs: 37732, python_online: true, mongodb_connected: true }} onNavigate={() => { }} onClearHistory={() => { }} onSelectPrediction={() => { }} user={mockUser} />);
    expect(screen.getByText(/Prediction Engine Online/i)).toBeInTheDocument();
  });

  test('PredictionView, RankingView, CompareView, ExplorerView render cleanly', () => {
    render(<PredictionView drugs={mockDrugs} cells={mockCells} history={[]} setHistory={() => { }} user={mockUser} />);
    expect(screen.getByRole('button', { name: /Analyze Drug Response/i })).toBeInTheDocument();

    render(<RankingView drugs={mockDrugs} cells={mockCells} onSelectPrediction={() => { }} user={mockUser} setHistory={() => { }} />);
    expect(screen.getByText(/Top-Ranked Drugs for Cell Line/i)).toBeInTheDocument();

    render(<CompareView drugs={mockDrugs} cells={mockCells} />);
    expect(screen.getByRole('button', { name: /Compare Drugs/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Select All/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Clear All/i })).toBeInTheDocument();

    render(<ExplorerView drugs={mockDrugs} cells={mockCells} stats={{ pairs: 37732 }} onSelectPrediction={() => { }} />);
    expect(screen.getByText(/37,732 measured drug–cell line pairs/i)).toBeInTheDocument();
  });

  test('ResultsView never renders Intermediate predictions as Sensitive or Resistant findings', () => {
    const intermediateOnlyHistory = [{
      _id: 'p1',
      type: 'single',
      drug: 'AZ6102',
      cell: 'SIDM00302',
      mean: -1.0,
      std: 0.12,
      lower_ci: -1.23,
      upper_ci: -0.77,
      sensitivity_label: 'Intermediate',
      uncertainty_level: 'low',
      uncertainty_label: 'Stable',
      timestamp: Date.now(),
    }];
    render(<ResultsView history={intermediateOnlyHistory} setHistory={() => { }} user={mockUser} onNavigate={() => { }} onSelectPrediction={() => { }} />);
    expect(screen.getByText(/No sensitive predictions yet/i)).toBeInTheDocument();
    expect(screen.getByText(/No resistant predictions yet/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Stable/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/MC Prediction Stability/i)).toBeInTheDocument();
  });

  test('ShapChart reconciles all 1,031 features in waterfall view', () => {
    const features = [
      { name: 'KEGG PROTEASOME', type: 'Expression', raw_name: 'EXP_KEGG_PROTEASOME', value: 0.5 },
      { name: 'TP53', type: 'Mutation', raw_name: 'MUT_TP53', value: -0.2 },
    ];
    render(<ShapChart features={features} baseValue={-1.0} predictedValue={2.0} totalFeatures={1031} />);
    expect(screen.getByText(/Showing 2 of 1,031 model features/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Waterfall/i }));
    expect(screen.getByText(/Other features \(1,029 omitted of 1,031\)/i)).toBeInTheDocument();
  });

  test('logToMicro correctly converts -log10(IC50) to micromolar string', () => {
    expect(parseFloat(logToMicro(2))).toBeCloseTo(0.01, 5);
    expect(parseFloat(logToMicro(0))).toBeCloseTo(1.0, 5);
    expect(parseFloat(logToMicro(-2))).toBeCloseTo(100.0, 5);
  });

  test('formatMicroMolar avoids truncating nanomolar drugs to 0.00', () => {
    expect(formatMicroMolar(2.39)).toBe('0.0041');
    expect(formatMicroMolar(0)).toBe('1.000');
  });

  test('responseToIC50 produces human-readable concentrations with appropriate units', () => {
    expect(responseToIC50(2)).toBe('10.0 nM');
    expect(responseToIC50(0)).toBe('1.00 µM');
    expect(responseToIC50(-3)).toBe('1.00 mM');
    expect(responseToIC50(5)).toBe('10.0 pM');
  });

  test('getUncertaintyInfo classifies Stable, Moderately Stable, and Variable consistently', () => {
    expect(getUncertaintyInfo({ std: 0.10 }).label).toBe('Stable');
    expect(getUncertaintyInfo({ std: 0.17 }).label).toBe('Moderately Stable');
    expect(getUncertaintyInfo({ std: 0.24 }).label).toBe('Variable');
    expect(getUncertaintyInfo({ confidence_label: 'high' }).label).toBe('Stable');
    expect(getUncertaintyInfo({ confidence_label: 'low' }).label).toBe('Variable');
  });

  test('checkThresholdOverlap flags uncertainty intervals crossing Q25 or Q75', () => {
    const thresholds = { q25: -1.34, q75: -0.75 };
    expect(checkThresholdOverlap(-1.20, -0.80, thresholds).overlaps).toBe(false);
    const crossQ75 = checkThresholdOverlap(-0.90, -0.60, thresholds);
    expect(crossQ75.overlaps).toBe(true);
    expect(crossQ75.crossedCutoffs[0]).toMatch(/Q75/);
  });

  test('appendHistory is pure and deduplicates matching _id', () => {
    const initial = [{ _id: '1', drug: 'Bortezomib', cell: 'SIDM00302' }];
    const next = appendHistory(initial, { _id: '1', drug: 'Bortezomib', cell: 'SIDM00302' });
    expect(next.length).toBe(1);
    expect(initial.length).toBe(1);
  });

  test('HomeView displays updated OncoPath hero copy and clean subtitle', () => {
    render(<HomeView onNavigate={() => { }} user={mockUser} />);
    expect(screen.getByText(/Explainable Drug Sensitivity Prediction for Precision Oncology/i)).toBeInTheDocument();
    expect(screen.getByText(/Explore cancer drug responses through pathway-based deep learning/i)).toBeInTheDocument();
    expect(screen.queryByText(/AI Engine/i)).toBeNull();
  });

  test('GlossaryView displays 1,031-feature taxonomy and two balanced evaluation cards without full-dataset metrics', () => {
    render(<GlossaryView />);
    expect(screen.getByText(/1,031 Multi-Omic & Chemical Descriptors/i)).toBeInTheDocument();
    expect(screen.getByText(/Published PathDSP — 10-Fold Cross-Validation/i)).toBeInTheDocument();
    expect(screen.getByText(/OncoPath — Reproduced Model Evaluation/i)).toBeInTheDocument();
    expect(screen.getByText(/0\.1818/)).toBeInTheDocument();
    expect(screen.getByText(/0\.4263/)).toBeInTheDocument();
    expect(screen.getByText(/0\.3156/)).toBeInTheDocument();
    expect(screen.getByText(/0\.8746/)).toBeInTheDocument();
    expect(screen.getByText(/0\.9353/)).toBeInTheDocument();
    expect(screen.getByText(/Evaluation metrics reported in the OncoPath research study\./i)).toBeInTheDocument();
    expect(screen.getByText(/The reported metrics represent separate model evaluations\./i)).toBeInTheDocument();
    expect(screen.queryByText(/0\.1555/)).toBeNull();
    expect(screen.queryByText(/0\.9638/)).toBeNull();
  });
});
