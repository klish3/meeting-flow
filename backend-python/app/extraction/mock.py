"""Deterministic, rule-based extractor implementing SPEC Appendix A exactly.

It is honest about being a mock (meeting.extractor == "mock"). Two rules are deliberately
wrong (R10 emits the placeholder "TBC"; R18 cites evidence that is not in the transcript)
so the validation guards are visible in the demo.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from typing import Any, Callable, Optional

from app.extraction.base import RawProposal

_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5}
_MONTHS = {
    m: i + 1
    for i, m in enumerate(
        ["january", "february", "march", "april", "may", "june", "july",
         "august", "september", "october", "november", "december"]
    )
}


def _num(s: str) -> int | float:
    s = s.replace(",", "")
    return float(s) if "." in s else int(s)


def _iso_date(m: re.Match[str]) -> Optional[str]:
    month = _MONTHS.get(m.group(2).lower())
    if month is None:
        return None
    try:
        return date(int(m.group(3)), month, int(m.group(1))).isoformat()
    except ValueError:
        return None


@dataclass(frozen=True)
class Rule:
    id: str
    pattern: str
    field_key: str
    value: Callable[[re.Match[str]], Any]
    confidence: float
    fixed_evidence: Optional[str] = None


RULES: list[Rule] = [
    Rule("R1", r"(one|two|three|four|five) children now", "number_of_dependants", lambda m: _WORDS[m.group(1).lower()], 0.9),
    Rule("R2", r"I'm now (Director of [A-Za-z]+)", "occupation", lambda m: m.group(1), 0.9),
    Rule("R3", r"now a company director", "employment_status", lambda m: "Company Director", 0.9),
    Rule("R4", r"salary is now ([\d,]+) a year", "gross_annual_income", lambda m: _num(m.group(1)), 0.95),
    Rule("R5", r"([\d,]+) a year all in", "gross_annual_income", lambda m: _num(m.group(1)), 0.7),
    Rule("R6", r"essential spending is about ([\d,]+) a month", "monthly_essential_expenditure", lambda m: _num(m.group(1)), 0.8),
    Rule("R7", r"maybe (\d{2}), maybe (\d{2})", "target_retirement_age", lambda m: int(m.group(1)), 0.4),
    Rule("R8", r"comfortable with a (balanced) approach", "attitude_to_risk", lambda m: "Balanced", 0.85),
    Rule("R9", r"yes, (cautious), definitely", "attitude_to_risk", lambda m: "Cautious", 0.9),
    Rule("R10", r"haven't really thought about it", "attitude_to_risk", lambda m: "TBC", 0.3),
    Rule("R11", r"added up to about ([\d,]+)", "total_pension_value", lambda m: _num(m.group(1)), 0.8),
    Rule("R12", r"cash pot is about ([\d,]+)", "cash_savings", lambda m: _num(m.group(1)), 0.9),
    Rule("R13", r"signed our wills", "has_will", lambda m: True, 0.9),
    Rule("R14", r"diagnosed with ([^.]+)\.", "health_notes", lambda m: m.group(1), 0.9),
    Rule("R15", r"my dad passed away in [A-Za-z]+", "vulnerability_flag", lambda m: True, 0.85),
    Rule(
        "R16", r"I'm finding it hard to focus on money stuff", "vulnerability_notes",
        lambda m: "Recent bereavement; client finding it hard to focus on financial matters", 0.8,
    ),
    Rule(
        "R17", r"next review for the (\d{1,2})(?:st|nd|rd|th) of ([A-Za-z]+) (\d{4})", "next_review_date",
        _iso_date, 0.9,
    ),
    Rule(
        "R18", r"now a company director", "marital_status", lambda m: "Married", 0.65,
        fixed_evidence="James mentioned his wedding last spring",
    ),
]

_COMPILED = [(r, re.compile(r.pattern, re.IGNORECASE)) for r in RULES]


class MockExtractor:
    name = "mock"

    def extract(
        self,
        transcript: str,
        fields: list[dict[str, Any]],
        current_values: dict[str, Any],
    ) -> list[RawProposal]:
        position = {f["key"]: i for i, f in enumerate(fields)}
        found: list[tuple[int, int, RawProposal]] = []
        for rule_index, (rule, rx) in enumerate(_COMPILED):
            m = rx.search(transcript)
            if not m:
                continue
            value = rule.value(m)
            if value is None:
                continue
            found.append((
                position.get(rule.field_key, len(fields)),
                rule_index,
                RawProposal(
                    field_key=rule.field_key,
                    proposed_value=value,
                    evidence=rule.fixed_evidence if rule.fixed_evidence is not None else m.group(0),
                    confidence=rule.confidence,
                ),
            ))
        found.sort(key=lambda t: (t[0], t[1]))
        return [p for _, _, p in found]
