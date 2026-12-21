"""Fast format and timing checks. No speech model, FFmpeg or network required."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import xml.etree.ElementTree as ET

from render import RATE, captions, defaults, gap, paragraphs, player, profile, track


class TestReading(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.parts = self.script([
            ("Scene Heading", "EXT. A STATION - DAY"),
            ("Action", "Two bags, $1 each. The clock reads 1:05 PM."),
            ("Character", "SAM (V.O.)"),
            ("Parenthetical", "(quietly)"),
            ("Dialogue", "Are you on the --"),
            ("Character", "JO"),
            ("Dialogue", "I'm there."),
            ("Action", "She waits."),
            ("Character", "SAM"),
            ("Dialogue", "Which platform?"),
            ("Scene Heading", "INT. A TRAIN - NIGHT"),
            ("Action", "The two bags are still there.")
        ])

    def script(self, lines):
        script = ET.Element("FinalDraft")
        body = ET.SubElement(script, "Content")
        for kind, line in lines:
            block = ET.SubElement(body, "Paragraph", Type=kind)
            ET.SubElement(block, "Text").text = line
        path = self.root / "test.fdx"
        ET.ElementTree(script).write(path, encoding="utf-8")
        return paragraphs(path)

    def test_roles(self):
        prefs = defaults(self.parts)
        self.assertEqual(len(prefs["cast"]), 3)
        self.assertEqual(self.parts[2]["cue"], "SAM (V.O.)")
        self.assertEqual(self.parts[2]["aside"], "(quietly)")
        self.assertEqual(self.parts[5]["aside"], "")
        self.assertEqual(profile(self.parts[2], prefs)[1], profile(self.parts[5], prefs)[1])
        self.assertEqual(self.parts[-1]["scene"], 2)

    def test_visible_text_is_unchanged(self):
        prefs = defaults(self.parts)
        prefs["pronounce"]["clock"] = "watch"
        self.assertEqual(profile(self.parts[0], prefs)[0], "Outside, A station, day.")
        self.assertEqual(profile(self.parts[1], prefs)[0], "Two bags, 1 dollar each. The watch reads 1 oh 5 PM.")
        self.assertIn("clock reads 1:05 PM", self.parts[1]["text"])

    def test_time_is_based_on_actual_audio_samples(self):
        one = self.root / "one.pcm"
        one.write_bytes(bytes(2 * RATE))
        self.parts[4]["hold"] = 1.6
        files = [one] * len(self.parts)
        full = sum(map(len, track(self.parts, files))) / (2 * RATE)
        only = sum(map(len, track(self.parts, files, True))) / (2 * RATE)
        self.assertAlmostEqual(full, self.parts[-1]["at"] + 2)
        self.assertAlmostEqual(only, self.parts[5]["speech"] + 2)
        self.assertAlmostEqual(self.parts[3]["speech"] - self.parts[2]["speech"], 1.025)
        self.assertAlmostEqual(self.parts[5]["speech"] - self.parts[3]["speech"], 2.6)
        self.assertNotIn("speech", self.parts[-1])
        self.assertGreater(gap(self.parts[5], self.parts[6]), 1)
        vtt = "".join(captions(self.parts))
        self.assertIn("00:00:00.380 --> 00:00:01.380", vtt)
        self.assertIn("SAM (V.O.)\n(quietly)\nAre you on the --", vtt)

    def test_script_text_is_data(self):
        title = "</script><script>throw 1</script>"
        self.parts[1]["text"] = title
        markup = player(title, self.parts)
        self.assertNotIn(title, markup)
        data = markup.split("const data = ", 1)[1].split(";\n", 1)[0]
        self.assertEqual(json.loads(data), dict(title=title, parts=self.parts))

    def test_reject_unrecognised_or_incomplete_scripts(self):
        for rows in ([], [("Action", "Prelude.")], [("Custom", "Skipped?")],
                     [("Scene Heading", "INT. HALL - DAY"), ("Dialogue", "Who am I?")]):
            with self.assertRaises(ValueError):
                self.script(rows)


if __name__ == "__main__":
    unittest.main()
