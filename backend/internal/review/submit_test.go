package review

import "testing"

func TestWordTransition(t *testing.T) {
	if n := nextWord(30, "mastered", Fail, false); n.Days != 1 || n.Status != "learning" || n.Mastery != "weak" || n.Errors != 1 {
		t.Fatal(n)
	}
	if n := nextWord(16, "learning", Pass, true); n.Days != 16 || !n.WeakPass || n.Status != "learning" {
		t.Fatal(n)
	}
	if n := nextWord(16, "learning", Pass, false); n.Days != 30 || n.Status != "mastered" || n.Mastery != "learned" {
		t.Fatal(n)
	}
	if n := nextWord(0, "learning", Pass, false); n.Days != 1 {
		t.Fatal(n)
	}
}
