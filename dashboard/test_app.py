import unittest
from datetime import date

import pandas as pd

from dashboard.app import filter_table, mask_email


class DashboardHelpersTest(unittest.TestCase):
    def test_mask_email_hides_the_local_part(self):
        self.assertEqual(mask_email("rohan@rvce.edu.in"), "r***@rvce.edu.in")
        self.assertEqual(mask_email(None), "")

    def test_filters_apply_date_category_year_status_and_search(self):
        data = pd.DataFrame([
            {
                "item": "Desk lamp",
                "category": "Other",
                "year": "2nd year",
                "status": "active",
                "createdAt": "2026-01-12T10:00:00Z",
            },
            {
                "item": "Lab coat",
                "category": "Lab gear",
                "year": "3rd year",
                "status": "sold",
                "createdAt": "2026-02-12T10:00:00Z",
            },
        ])
        result = filter_table(
            data,
            date(2026, 1, 1),
            date(2026, 1, 31),
            ["Other"],
            ["2nd year"],
            ["active"],
            "lamp",
        )
        self.assertEqual(result["item"].tolist(), ["Desk lamp"])


if __name__ == "__main__":
    unittest.main()
