"""Check the daily link's name in the shipped HTML, without installing site dependencies."""
import unittest
from html.parser import HTMLParser
from pathlib import Path


class DailyLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.picks = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and "data-arcade-pick" in attrs:
            self.picks.append(attrs)


class DailyPickTest(unittest.TestCase):
    def test_task_and_badge_are_named_once(self):
        page = DailyLinks()
        page.feed((Path(__file__).resolve().parents[2] / "index.html").read_text(encoding="utf-8"))
        page.close()
        self.assertEqual(len(page.picks), 1)
        link = page.picks[0]
        names = link.get("aria-labelledby", "").split()
        self.assertEqual(names, ["pick-label", "pick-game", "pick-task", "pick-badge", "pick-action"])
        descriptions = link.get("aria-describedby", "").split()
        self.assertEqual([ref for ref in descriptions if ref in names], [])


if __name__ == "__main__":
    unittest.main()
