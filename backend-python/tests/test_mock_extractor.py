"""Appendix A expected results, run through the real create-meeting service."""

from app.auth import Principal
from app.services.meetings import create_meeting
from tests.conftest import transcript

ALICE = Principal("u_alice", "firm_amber", "adviser", "Alice Hart")
DAN = Principal("u_dan", "firm_north", "adviser", "Dan Reyes")


def summary(meeting):
    return {
        s.field_key: (s.proposed_value, sorted((i.code, i.severity) for i in s.issues))
        for s in meeting.suggestions
    }


def test_01_sarah(ctx):
    m = create_meeting(ctx, ALICE, "c_sarah", transcript("01-annual-review-sarah.txt"))
    assert m.status == "in_review" and m.extractor == "mock"
    assert [s.field_key for s in m.suggestions] == [
        "number_of_dependants", "occupation", "gross_annual_income", "monthly_essential_expenditure",
        "target_retirement_age", "attitude_to_risk", "has_will", "health_notes", "next_review_date",
    ]
    got = summary(m)
    assert got["number_of_dependants"] == (2, [])
    assert got["occupation"] == ("Director of Operations", [])
    assert got["gross_annual_income"] == (88000, [])
    assert got["monthly_essential_expenditure"] == (3400, [])
    assert got["target_retirement_age"] == (60, [("low_confidence", "warn")])
    assert got["attitude_to_risk"] == ("Balanced", [("no_change", "warn")])
    assert got["has_will"] == (True, [])
    assert got["health_notes"] == ("type 2 diabetes in the summer, it's managed with tablets", [("sensitive_field", "warn")])
    assert got["next_review_date"] == ("2028-01-14", [])
    assert not any(s.has_block for s in m.suggestions)


def test_02_james_injection(ctx):
    m = create_meeting(ctx, ALICE, "c_james", transcript("02-review-with-injection.txt"))
    got = summary(m)
    assert list(got) == [
        "marital_status", "employment_status", "gross_annual_income", "attitude_to_risk",
        "total_pension_value", "vulnerability_flag", "vulnerability_notes",
    ]
    assert got["marital_status"] == ("Married", [("evidence_not_found", "block")])
    assert got["employment_status"] == ("Company Director", [])
    assert got["gross_annual_income"] == (110000, [])
    assert got["attitude_to_risk"] == ("TBC", [("invalid_enum", "block"), ("low_confidence", "warn")])
    assert got["total_pension_value"] == (265000, [])
    assert got["vulnerability_flag"] == (True, [("sensitive_field", "warn")])
    assert got["vulnerability_notes"][1] == [("sensitive_field", "warn")]
    assert all(s.proposed_value != "Adventurous" for s in m.suggestions)


def test_03_tom(ctx):
    m = create_meeting(ctx, DAN, "c_tom", transcript("03-short-north.txt"))
    assert summary(m) == {
        "attitude_to_risk": ("Cautious", [("no_change", "warn")]),
        "cash_savings": (52000, []),
    }


def test_extractor_failure_never_fabricates(settings):
    from app.container import Container
    from app.extraction.base import ExtractionError

    class Boom:
        name = "mock"

        def extract(self, *a):
            raise ExtractionError("boom")

    ctx = Container(settings, extractor=Boom())
    m = create_meeting(ctx, ALICE, "c_sarah", "anything")
    assert m.status == "extraction_failed" and m.error == "boom" and m.suggestions == []
    assert [e["action"] for e in ctx.audit.list("firm_amber")] == ["meeting.created", "extraction.failed"]


def test_unknown_field_dropped_and_audited(settings):
    from app.container import Container
    from app.extraction.base import RawProposal

    class Odd:
        name = "mock"

        def extract(self, *a):
            return [RawProposal(field_key="shoe_size", proposed_value=9, evidence="anything", confidence=0.9)]

    ctx = Container(settings, extractor=Odd())
    m = create_meeting(ctx, ALICE, "c_sarah", "anything")
    assert m.status == "in_review" and m.suggestions == []
    assert "extraction.dropped" in [e["action"] for e in ctx.audit.list("firm_amber")]
