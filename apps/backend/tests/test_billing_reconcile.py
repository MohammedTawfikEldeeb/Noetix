from app.services.billing.pricing import CREDIT_SCALE
from app.services.billing.reconcile import clamp_grant

C = CREDIT_SCALE


def test_a_grant_within_the_allowance_is_left_alone():
    assert clamp_grant(20 * C, 15 * C, 20 * C) == (20 * C, 15 * C)
    assert clamp_grant(10 * C, 10 * C, 20 * C) == (10 * C, 10 * C)  # never raised here; top-ups are the lifecycle's job


def test_an_untouched_oversized_grant_is_cut_to_the_new_allowance():
    assert clamp_grant(100 * C, 100 * C, 20 * C) == (20 * C, 20 * C)


def test_credits_already_spent_stay_spent():
    # 100 granted, 30 used: allowance 20 leaves nothing, not 20 fresh credits.
    assert clamp_grant(100 * C, 70 * C, 20 * C) == (20 * C, 0)
    # 100 granted, 5 used: allowance 20 leaves 15.
    assert clamp_grant(100 * C, 95 * C, 20 * C) == (20 * C, 15 * C)


def test_the_result_always_satisfies_the_grant_check_constraint():
    for amount, remaining, allowance in [(100, 100, 20), (100, 0, 20), (100, 50, 99), (5, 5, 20), (100, 1, 0)]:
        new_amount, new_remaining = clamp_grant(amount * C, remaining * C, allowance * C)
        assert 0 <= new_remaining <= new_amount
