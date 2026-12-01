import pandas as pd
import torch
import numpy as np
import requests

# 1. Load a representative sample across multiple drugs and cell lines
print("Loading representative dataset sample...")
df = pd.read_csv("../input.txt", sep="\t", usecols=["drug", "cell", "resp"])
total_rows = len(df)
np.random.seed(42)
sample_size = 200
sample_indices = set(np.sort(np.random.choice(total_rows, size=sample_size, replace=False)))

features_batch = []
with open("../input.txt") as f:
    f.readline()
    for row_idx, line in enumerate(f):
        if row_idx in sample_indices:
            parts = line.strip().split("\t")
            features_batch.append([float(x) for x in parts[2:1033]])
        if len(features_batch) == sample_size:
            break

stds = []

# 2. Get predictions and std for each sample via model service
print(f"Running MC-Dropout passes for {len(features_batch)} samples...")
for i, features in enumerate(features_batch):
    payload = {"features": features}
    response = requests.post("http://localhost:8000/predict_with_confidence", json=payload)
    
    if response.status_code == 200:
        data = response.json()
        stds.append(data['std'])
    else:
        print(f"Error at index {i}: {response.text}")

# 3. Calculate percentiles
if stds:
    stds = np.array(stds)
    cutoff_90 = np.percentile(stds, 90)
    cutoff_95 = np.percentile(stds, 95)
    cutoff_99 = np.percentile(stds, 99)

    print("-" * 35)
    print(f"Processed {len(stds)} representative samples.")
    print(f"Average std: {np.mean(stds):.4f}")
    print(f"Median std:  {np.median(stds):.4f}")
    print(f"Max std:     {np.max(stds):.4f}")
    print(f"Suggested Cutoff (90th percentile): {cutoff_90:.4f}")
    print(f"Suggested Cutoff (95th percentile): {cutoff_95:.4f}")
    print(f"Suggested Cutoff (99th percentile): {cutoff_99:.4f}")
    print("-" * 35)
