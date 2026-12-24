"""GOV.UK Plan 2 Content API parsers split cleanly by dataset."""

from ingestion.govuk.interest_rates import parse_plan2_interest_rates
from ingestion.govuk.thresholds import parse_plan2_thresholds
from ingestion.govuk.worked_examples import parse_plan2_worked_examples

__all__ = [
    "parse_plan2_interest_rates",
    "parse_plan2_thresholds",
    "parse_plan2_worked_examples",
]
