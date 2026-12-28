package safety

import "testing"

func TestFixWeekdays(t *testing.T) {
	facts := &Facts{}
	facts.Add("find_slots", []byte(`{"options":[{"date":"2026-12-29"},{"date":"2026-12-28"}]}`))
	for in, want := range map[string]string{
		"For Monday, 29 December, Dr. Rao is free.":                  "For Tuesday, 29 December, Dr. Rao is free.",
		"Dr. Rao is free on 29 December (Monday).":                   "Dr. Rao is free on 29 December (Tuesday).",
		"सोमवार 29 December को":                                      "मंगलवार 29 December को",
		"సోమవారం, 29 డిసెంబర్":                                       "మంగళవారం, 29 డిసెంబర్",
		"Monday has no free time. The next is Tuesday, 29 December.": "Monday has no free time. The next is Tuesday, 29 December.",
		"On Monday, 28 December at 9.":                               "On Monday, 28 December at 9.",
		"No time on Monday; 29 December is open.":                    "No time on Monday; 29 December is open.",
	} {
		if got := FixWeekdays(in, facts); got != want {
			t.Errorf("%q -> %q", in, got)
		}
	}
}
