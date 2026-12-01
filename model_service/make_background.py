import pandas as pd
import numpy as np
import torch
import os

print("Sampling 200 representative rows from input.txt across diverse drugs and cell lines...")
# Read columns needed
df = pd.read_csv("../input.txt", sep="\t", usecols=["drug", "cell", "resp"])
total_rows = len(df)
print(f"Total dataset pairs: {total_rows}")

# Set reproducible random seed
np.random.seed(42)
# Sample 200 indices randomly and uniformly across the entire dataset
sample_indices = np.sort(np.random.choice(total_rows, size=200, replace=False))
sample_meta = df.iloc[sample_indices]

print(f"Sampled 200 rows. Unique drugs in sample: {sample_meta['drug'].nunique()}")
print(f"Sampled unique cell lines: {sample_meta['cell'].nunique()}")
print(f"Sampled response mean: {sample_meta['resp'].mean():.4f} (Dataset mean: {df['resp'].mean():.4f})")
print(f"Sampled response std:  {sample_meta['resp'].std():.4f} (Dataset std:  {df['resp'].std():.4f})")

# Now extract the exact 1031 feature columns for these 200 sampled rows
# Using chunked reading to be memory efficient
features_list = []
curr_idx = 0
sample_set = set(sample_indices)

with open("../input.txt") as f:
    header = f.readline().strip().split("\t")
    feature_names = header[2:1033]
    assert len(feature_names) == 1031, f"Expected 1031 features, got {len(feature_names)}"
    
    for row_idx, line in enumerate(f):
        if row_idx in sample_set:
            parts = line.strip().split("\t")
            feats = [float(x) for x in parts[2:1033]]
            features_list.append(feats)
        if len(features_list) == 200:
            break

features_tensor = torch.tensor(features_list, dtype=torch.float32)
print("Features tensor shape:", features_tensor.shape)

output_path = "shap_background.pt"
torch.save(features_tensor, output_path)
print(f"Saved representative background to {output_path} successfully!")
