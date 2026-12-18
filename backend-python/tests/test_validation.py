from app.extraction.validate import evidence_in_transcript, validate_edit, validate_proposal


def codes(issues):
    return [(i.code, i.severity) for i in issues]


def prop(shared, key, value, evidence="hello world", confidence=0.9, current=None, transcript="Hello   World again"):
    return validate_proposal(
        field=shared.fields_by_key.get(key), proposed_value=value, evidence=evidence,
        confidence=confidence, current_value=current, transcript=transcript,
    )


def test_valid_proposal_has_no_issues(shared):
    assert prop(shared, "gross_annual_income", 88000, current=72000) == []


def test_unknown_field_is_dropped(shared):
    assert prop(shared, "favourite_colour", "blue") is None


def test_invalid_enum_placeholder_and_case(shared):
    for bad in ["TBC", "[unknown]", "N/A", "balanced", 3]:
        assert ("invalid_enum", "block") in codes(prop(shared, "attitude_to_risk", bad))
    assert prop(shared, "attitude_to_risk", "Balanced", current="Cautious") == []


def test_invalid_type(shared):
    assert codes(prop(shared, "gross_annual_income", "88000")) == [("invalid_type", "block")]
    assert codes(prop(shared, "gross_annual_income", True)) == [("invalid_type", "block")]
    assert codes(prop(shared, "number_of_dependants", 1.5)) == [("invalid_type", "block")]
    assert codes(prop(shared, "has_will", "yes")) == [("invalid_type", "block")]
    assert codes(prop(shared, "next_review_date", "14/01/2028")) == [("invalid_type", "block")]
    assert codes(prop(shared, "next_review_date", "2028-02-30")) == [("invalid_type", "block")]
    assert codes(prop(shared, "occupation", "   ")) == [("invalid_type", "block")]


def test_out_of_range(shared):
    assert codes(prop(shared, "target_retirement_age", 45)) == [("out_of_range", "block")]
    assert codes(prop(shared, "gross_annual_income", -1)) == [("out_of_range", "block")]


def test_evidence_not_found_and_normalisation(shared):
    assert ("evidence_not_found", "block") in codes(prop(shared, "has_will", True, evidence="never said this"))
    assert ("evidence_not_found", "block") in codes(prop(shared, "has_will", True, evidence="   "))
    # case, whitespace and surrounding quotes are normalised
    assert prop(shared, "has_will", True, evidence='"HELLO world"') == []
    assert evidence_in_transcript("“hello  world”", "x Hello\n world y")


def test_no_change_sensitive_low_confidence_are_warnings(shared):
    assert codes(prop(shared, "attitude_to_risk", "Balanced", current="Balanced")) == [("no_change", "warn")]
    assert codes(prop(shared, "has_will", True, current=1)) == []  # bool is not the number 1
    assert codes(prop(shared, "health_notes", "x", current="")) == [("sensitive_field", "warn")]
    assert codes(prop(shared, "cash_savings", 5, confidence=0.59)) == [("low_confidence", "warn")]
    assert codes(prop(shared, "cash_savings", 5, confidence=0.6)) == []


def test_edit_skips_evidence_and_confidence(shared):
    f = shared.fields_by_key["attitude_to_risk"]
    assert validate_edit(f, "Cautious", "Moderately Adventurous") == []
    assert codes(validate_edit(f, "TBC", "Cautious")) == [("invalid_enum", "block")]
