"""Isolation Forest, implemented from scratch (Liu, Ting & Zhou, ICDM 2008).

Pure Python on purpose: the whole project runs on the standard library, and the
algorithm is small enough to be worth owning. Anomalies are isolated by random
axis-aligned splits in fewer steps than normal points, so a short average path
length across many random trees means "anomalous".
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass

EULER_GAMMA = 0.5772156649015329


def c(n: int) -> float:
    """Average path length of an unsuccessful BST search over n points."""
    if n <= 1:
        return 0.0
    if n == 2:
        return 1.0
    return 2.0 * (math.log(n - 1) + EULER_GAMMA) - 2.0 * (n - 1) / n


@dataclass
class _Node:
    size: int
    feature: int = -1
    threshold: float = 0.0
    left: "_Node | None" = None
    right: "_Node | None" = None


def _build(points: list[list[float]], depth: int, limit: int, rng: random.Random) -> _Node:
    n = len(points)
    if depth >= limit or n <= 1:
        return _Node(size=n)
    dims = len(points[0])
    # Pick a random feature that actually varies in this node.
    features = list(range(dims))
    rng.shuffle(features)
    for f in features:
        lo = min(p[f] for p in points)
        hi = max(p[f] for p in points)
        if hi > lo:
            t = rng.uniform(lo, hi)
            left = [p for p in points if p[f] < t]
            right = [p for p in points if p[f] >= t]
            return _Node(
                size=n,
                feature=f,
                threshold=t,
                left=_build(left, depth + 1, limit, rng),
                right=_build(right, depth + 1, limit, rng),
            )
    return _Node(size=n)  # all points identical


def _path_length(x: list[float], node: _Node, depth: int = 0) -> float:
    while node.left is not None and node.right is not None:
        node = node.left if x[node.feature] < node.threshold else node.right
        depth += 1
    return depth + c(node.size)


class IsolationForest:
    def __init__(self, n_trees: int = 200, sample_size: int = 128, seed: int = 0):
        self.n_trees = n_trees
        self.sample_size = sample_size
        self.seed = seed
        self.trees: list[_Node] = []
        self._psi = 0

    def fit(self, X: list[list[float]]) -> "IsolationForest":
        rng = random.Random(self.seed)
        self._psi = min(self.sample_size, len(X))
        limit = math.ceil(math.log2(max(self._psi, 2)))
        self.trees = [
            _build(rng.sample(X, self._psi), 0, limit, rng) for _ in range(self.n_trees)
        ]
        return self

    def score(self, X: list[list[float]]) -> list[float]:
        """Anomaly score in (0, 1]; ~0.5 is ordinary, values close to 1 are anomalies."""
        denom = c(self._psi) or 1.0
        out = []
        for x in X:
            mean_h = sum(_path_length(x, t) for t in self.trees) / len(self.trees)
            out.append(2.0 ** (-mean_h / denom))
        return out
