#!/usr/bin/env python3
"""BM25 關鍵字搜尋：找出 Markdown 裡最相關的段落。離線執行，只用標準函式庫。

    python3 bm25_search.py "負採樣" "negative sampling" --in docs notes
"""
import math
import sys

from search_text import query_terms, ranked, run_cli, term_counts

K1, B = 1.5, 0.75


class BM25:
    def __init__(self, sections, k1=K1, b=B):
        self.k1, self.b = k1, b
        self.counts = {s['id']: term_counts(s) for s in sections}
        self.lengths = {i: sum(c.values()) for i, c in self.counts.items()}
        self.average = (sum(self.lengths.values()) / len(self.lengths) if self.lengths else 0) or 1

    def search(self, query):
        scores = {}
        for term in query_terms(query):
            having = [i for i, c in self.counts.items() if term in c]
            idf = math.log(1 + (len(self.counts) - len(having) + 0.5) / (len(having) + 0.5))
            for i in having:
                tf = self.counts[i][term]
                norm = self.k1 * (1 - self.b + self.b * self.lengths[i] / self.average)
                scores[i] = scores.get(i, 0) + idf * tf * (self.k1 + 1) / (tf + norm)
        return ranked(scores)


if __name__ == '__main__':
    sys.exit(run_cli(__file__, 'BM25 關鍵字搜尋', lambda sections, args: BM25(sections)))
