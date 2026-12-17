"""Optional NumPy checks; no model, network or recordings required."""

import unittest

from scripts.bilingual_alignment import force_path, time_words
import numpy as np


class BilingualAlignmentTest(unittest.TestCase):
    encoded = (["人", "人", "go"], [1, 1, 2], [0, 1, 2])
    logits = np.array(
        [[0, 7, 0], [7, 0, 1], [1, 6, 0], [1, 0, 9], [9, 0, 1]], dtype=np.float32
    )

    def test_repeated_labels_need_a_blank(self):
        self.assertEqual(
            force_path(self.logits, self.encoded[1]), [(0, 0), (2, 1), (3, 2)]
        )
        with self.assertRaisesRegex(ValueError, "too short"):
            force_path(self.logits[[0, 2, 3]], self.encoded[1])

    def test_word_boundaries(self):
        report = time_words(self.logits, self.encoded, 60, 300)
        self.assertEqual(report["anchored"], 3)
        self.assertEqual(
            [(w["startMs"], w["endMs"]) for w in report["words"]],
            [(0, 60), (60, 150), (150, 300)],
        )

    def test_unrelated_audio_rejected_even_when_a_path_exists(self):
        with self.assertRaisesRegex(ValueError, "Transcript mismatch"):
            time_words(np.tile([7, 0, 0], (10, 1)), self.encoded, 60, 600)
