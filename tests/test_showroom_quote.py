"""The original quote page's server side (server/clear_room.py make_quote), as the house-plan showroom and the legacy
OfficeIn quote page use it: lines priced from the product file, and a finish (room composer colour/material or fabric;
Workplace / House plan real option, `o-<value>` on the page) kept on the line.

    python3 -m unittest tests.test_showroom_quote -v
"""
import importlib.util
import json
import os
import sys
import tempfile
import unittest

TMP = tempfile.mkdtemp(prefix="showroom-quote-")
PRODUCTS = os.path.join(TMP, "products.json")
os.environ.setdefault("GEMINI_API_KEY", "test")
os.environ.setdefault("STATE_FILE", os.path.join(TMP, "state", "usage.json"))
SERVER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server")
sys.path.insert(0, SERVER)
# A private copy of the module, so suites that import clear_room after setting their own environment get theirs.
_spec = importlib.util.spec_from_file_location("clear_room_quote_test", os.path.join(SERVER, "clear_room.py"))
clear_room = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(clear_room)

with open(PRODUCTS, "w") as f:
    json.dump({"currency": "INR", "pricesAsOf": "2026-11-23", "products": [
        {"productId": "1", "code": "RW-1", "name": "Aurex", "url": "https://example.com/aurex", "planId": "rockworth_aurex",
         "options": [{"name": "Colour", "values": ["White", "Black"]}],
         "variants": [{"id": "v-white", "title": "White", "options": ["White"], "price": 17002, "sku": "A-W"},
                      {"id": "v-black", "title": "Black", "options": ["Black"], "price": 15002, "sku": "A-B"}]},
        {"productId": "2", "code": "VH-2", "name": "Nash Sofa", "url": "https://example.com/nash", "options": [],
         "variants": [{"id": "v-n", "title": "Default Title", "options": [], "price": 90000}]}]}, f)

CONTACT = {"name": "Asha", "email": "asha@example.com"}


class ShowroomQuoteTest(unittest.TestCase):
    # Pointed at this test's files only while it runs (other suites import clear_room with their own).
    def setUp(self):
        self.kept = clear_room.PRODUCTS_FILE, clear_room.QUOTES_DIR
        clear_room.PRODUCTS_FILE, clear_room.QUOTES_DIR = PRODUCTS, os.path.join(TMP, "quotes")

    def tearDown(self):
        clear_room.PRODUCTS_FILE, clear_room.QUOTES_DIR = self.kept

    def quote(self, *items):
        return clear_room.make_quote({"items": list(items), "contact": CONTACT, "source": "houseplan"})

    def test_plain_quote(self):
        q = self.quote({"productId": "1", "variantId": "v-black", "qty": 2}, {"productId": "2", "variantId": "v-n", "qty": 1})
        self.assertEqual([(l["name"], l["unitPrice"], l["lineTotal"]) for l in q["lines"]], [("Aurex", 15002, 30004), ("Nash Sofa", 90000, 90000)])
        self.assertEqual(q["subtotal"], 120004)
        with open(os.path.join(TMP, "quotes", q["number"] + ".json")) as f:
            self.assertEqual(json.load(f)["subtotal"], 120004)

    def test_room_composer_finishes_unchanged(self):
        q = self.quote({"productId": "2", "variantId": "v-n", "qty": 1, "finish": {"colour": "#AABBCC", "material": "velvet"}},
                       {"productId": "2", "variantId": "v-n", "qty": 1, "finish": {"look": "cozy-ink"}})
        self.assertEqual([l["finish"]["label"] for l in q["lines"]], ["Colour #AABBCC · Velvet", "Fabric: Cozy Ink"])
        for bad in ({"colour": "red", "material": "velvet"}, {"look": "x y"}, "white"):
            with self.assertRaises(ValueError):
                self.quote({"productId": "2", "variantId": "v-n", "qty": 1, "finish": bad})

    def test_plan_option_finish_confirms(self):
        # The plan sends o-White; the page selects the White variant and sends {option: "White"}. It used to be refused.
        q = self.quote({"productId": "1", "variantId": "v-white", "qty": 3, "finish": {"option": "White"}})
        self.assertEqual((q["lines"][0]["unitPrice"], q["lines"][0]["finish"]), (17002, {"option": "White", "label": "Finish: White"}))

    def test_option_must_be_the_variants_own(self):
        for bad in ({"option": "Black"}, {"option": "Gold"}, {"option": 5}):
            with self.assertRaises(ValueError):
                self.quote({"productId": "1", "variantId": "v-white", "qty": 1, "finish": bad})


if __name__ == "__main__":
    unittest.main()
