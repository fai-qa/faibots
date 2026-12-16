"""Offline unit tests. Run python -B scripts/test_benchmark_voice.py."""
import struct
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import benchmark_voice as bench


class VoiceBenchmark(unittest.TestCase):
    def test_bilingual_normalization(self):
        self.assertEqual(bench.words("Hello، عالَم!\n42."), ["hello", "عالَم", "42"])
        self.assertEqual(bench.words("re\u0301sume\u0301"), ["résumé"])

    def test_edit_distance_including_empty_results(self):
        words = ["one", "two", "three"]
        self.assertEqual(bench.distance(words, words), 0)
        self.assertEqual(bench.distance(words, ["one", "too", "three"]), 1)
        self.assertEqual(bench.distance(words, ["one", "three"]), 1)
        self.assertEqual(bench.distance(words, ["one", "new", "two", "three"]), 1)
        self.assertEqual(bench.distance(words, []), 3)

    def test_pooled_error_and_nearest_rank_tail(self):
        clips = [dict(words=1, edits=0, frames=16000, ms=i, empty=False) for i in range(1, 20)]
        clips.append(dict(words=6, edits=6, frames=32000, ms=200, empty=True))
        result = bench.summarize(clips[::-1])
        self.assertEqual(result["wordErrorPercent"], 24)
        self.assertEqual(result["medianMs"], 10.5)
        self.assertEqual(result["p95Ms"], 19)
        self.assertEqual(result["empty"], 1)
        self.assertEqual(result["audioSeconds"], 21)

    def test_audio_conversion_and_rejection(self):
        audio = (b"RIFF" + struct.pack("<I", 70) + b"WAVEfmt " +
                 struct.pack("<IHHIIHHH", 18, 3, 1, 16000, 64000, 4, 32, 0) +
                 b"fact" + struct.pack("<II", 4, 5) + b"data" + struct.pack("<I5f", 20, -1.5, -.5, 0, .5, 1))
        self.assertEqual(bench.pcm16(audio, 5), struct.pack("<5h", -32768, -16384, 0, 16384, 32767))
        with self.assertRaises(ValueError):
            bench.pcm16(audio, 6)
        with self.assertRaises(ValueError):
            bench.pcm16(audio[:-1], 5)

    def test_no_fetch_or_replacement_without_consent(self):
        with TemporaryDirectory() as tmp, patch("urllib.request.urlopen") as fetch:
            cache = Path(tmp)
            with self.assertRaises(ValueError):
                bench.prepare(cache, False)
            first = cache / next(iter(bench.FILES))
            first.write_bytes(b"wrong file")
            with self.assertRaises(ValueError):
                bench.prepare(cache, True)
            fetch.assert_not_called()
            self.assertEqual(first.read_bytes(), b"wrong file")


if __name__ == "__main__":
    unittest.main()
