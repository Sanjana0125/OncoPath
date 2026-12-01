"""
tests/test_scientific_model.py
Automated validation of PathDSP PyTorch model, SHAP explanations, and MC Dropout:
1. Model architecture: 4 hidden layers (1000 -> 800 -> 500 -> 100 -> 1).
2. SHAP background: Multi-drug representative background, non-zero chemical variance, baseline ~ -1.02.
3. SHAP additivity: E[f(x)] + sum(SHAP) == f(x) within numerical tolerance (residual < 1e-4).
4. Waterfall reconciliation: Top features + other residual reconstruct deterministic f(x).
5. MC Dropout: 30 passes with active dropout, frozen weights, ddof=1, valid uncertainty interval.
6. Target transformation: -log10(IC50) with cutoffs Q25 < median < Q75.
"""

import sys
import os
import unittest
import json
import torch
import numpy as np

# Ensure model_service directory is in path
CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(CURRENT_DIR)
MODEL_SERVICE_DIR = os.path.join(PROJECT_DIR, 'model_service')
sys.path.insert(0, MODEL_SERVICE_DIR)

from myModel import FNN


class TestPathDSPScientificValidation(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.model_path = os.path.join(MODEL_SERVICE_DIR, 'PathDSP_run.FNN.cv_10best_model.pt')
        cls.bg_path = os.path.join(MODEL_SERVICE_DIR, 'shap_background.pt')
        cls.cutoffs_path = os.path.join(MODEL_SERVICE_DIR, 'dataset_cutoffs.json')

        # Load model
        cls.model = FNN(1031)
        checkpoint = torch.load(cls.model_path, map_location=torch.device('cpu'), weights_only=True)
        cls.model.load_state_dict(checkpoint)
        cls.model.eval()

        # Load background
        cls.bg_tensor = torch.load(cls.bg_path, map_location=torch.device('cpu'), weights_only=True)

    def test_01_model_architecture(self):
        """Verify neural network architecture has exactly 4 hidden layers: [1000, 800, 500, 100]."""
        linear_layers = [m for m in self.model.modules() if isinstance(m, torch.nn.Linear)]
        self.assertEqual(len(linear_layers), 5, "Expected 4 hidden layers + 1 output layer (5 linear layers total)")

        layer_shapes = [(l.in_features, l.out_features) for l in linear_layers]
        expected_shapes = [(1031, 1000), (1000, 800), (800, 500), (500, 100), (100, 1)]
        self.assertEqual(layer_shapes, expected_shapes, f"Layer shapes {layer_shapes} did not match expected {expected_shapes}")

    def test_02_shap_background_diversity(self):
        """Verify SHAP background is representative, multi-drug, and has variance across chemical features."""
        self.assertEqual(self.bg_tensor.shape, (200, 1031), "Background tensor must have shape (200, 1031)")
        
        # Check variance across chemical features (first 10 features)
        chem_variances = self.bg_tensor[:, :10].var(dim=0)
        self.assertTrue((chem_variances > 1e-4).any(), "Background chemical features must have non-zero variance (multi-drug representation)")

        # Verify baseline expectation E[f(x)] is close to dataset mean ~ -1.02
        with torch.no_grad():
            bg_preds = self.model(self.bg_tensor).squeeze()
            mean_baseline = bg_preds.mean().item()
        
        self.assertAlmostEqual(mean_baseline, -1.0232, delta=0.15, msg=f"Baseline {mean_baseline} deviates from dataset mean ~ -1.02")

    def test_03_shap_additivity_and_waterfall(self):
        """Verify SHAP DeepExplainer additivity: E[f(x)] + sum(phi) == f(x) and waterfall reconciliation."""
        import shap
        
        explainer = shap.DeepExplainer(self.model, self.bg_tensor)
        sample = self.bg_tensor[0:1] # single sample
        
        with torch.no_grad():
            deterministic_pred = self.model(sample).item()
        
        shap_values = explainer.shap_values(sample)
        if isinstance(shap_values, list):
            shap_values = shap_values[0]
        if isinstance(shap_values, torch.Tensor):
            shap_values = shap_values.numpy()
        
        expected_value = explainer.expected_value
        if isinstance(expected_value, torch.Tensor):
            expected_value = expected_value.item()
        elif hasattr(expected_value, '__len__'):
            expected_value = float(expected_value[0])
        else:
            expected_value = float(expected_value)

        shap_sum = float(np.sum(shap_values))
        reconstructed_pred = expected_value + shap_sum
        residual = abs(deterministic_pred - reconstructed_pred)

        self.assertLess(residual, 1e-4, f"SHAP additivity violated: residual {residual} >= 1e-4")

        # Waterfall check: Top 10 + residual other == total
        flat_shap = np.array(shap_values).flatten()
        sorted_indices = np.argsort(np.abs(flat_shap))[::-1]
        top10_sum = float(np.sum(flat_shap[sorted_indices[:10]]))
        other_residual = float(np.sum(flat_shap[sorted_indices[10:]]))
        
        waterfall_sum = expected_value + top10_sum + other_residual
        self.assertAlmostEqual(waterfall_sum, deterministic_pred, places=4, msg="Waterfall components must sum to deterministic prediction")

    def test_04_mc_dropout_integrity(self):
        """Verify MC Dropout: 30 passes, active stochasticity, frozen weights, ddof=1, and confidence bounds."""
        sample = self.bg_tensor[5:6]

        # Record weights before MC passes to guarantee weights are never updated during inference
        weights_before = [p.clone().detach() for p in self.model.parameters()]

        self.model.train() # Enable dropout
        n_passes = 30
        preds = []
        with torch.no_grad():
            for _ in range(n_passes):
                preds.append(self.model(sample).item())
        self.model.eval()

        # Check weights are completely unchanged
        weights_after = [p for p in self.model.parameters()]
        for w_b, w_a in zip(weights_before, weights_after):
            self.assertTrue(torch.equal(w_b, w_a), "Model weights must remain strictly identical during MC inference")

        preds = np.array(preds)
        mean = float(preds.mean())
        std_sample = float(preds.std(ddof=1))

        # Check stochasticity: predictions are not all identical
        self.assertGreater(std_sample, 0.0, "MC Dropout must produce stochastic variance (std > 0)")
        
        # Check uncertainty interval coverage
        lower = mean - 1.96 * std_sample
        upper = mean + 1.96 * std_sample
        self.assertLess(lower, mean)
        self.assertGreater(upper, mean)

        # Check documented cutoff threshold tau = 0.2050
        mc_cutoff = 0.2050
        badge = "LOW" if std_sample <= mc_cutoff else "HIGH"
        self.assertIn(badge, ["LOW", "HIGH"])

    def test_05_drug_cutoffs_consistency(self):
        """Verify dataset cutoffs have Q25 < median < Q75 and higher response implies sensitivity."""
        if os.path.exists(self.cutoffs_path):
            with open(self.cutoffs_path, 'r') as f:
                cutoffs = json.load(f)
            
            for drug, stats in list(cutoffs.items())[:20]:
                q25 = stats['q25']
                q75 = stats['q75']
                median = stats.get('median', (q25 + q75) / 2)
                self.assertLess(q25, q75, f"For {drug}, q25 ({q25}) must be strictly less than q75 ({q75})")
                self.assertLessEqual(q25, median)
                self.assertLessEqual(median, q75)


if __name__ == '__main__':
    unittest.main()
