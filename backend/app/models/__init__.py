"""All tables, one file per area so parallel work rarely touches the same file.

Import models from here, so that every table is registered before it is used.
"""

from app.models.alerts import AlertKind, AlertSnooze
from app.models.bids import BidDefaults, BidEstimate
from app.models.cars import PURCHASED_STAGES, VIN_PATTERN, Car, Stage, StageChange, TitleType
from app.models.dealer import DealerLicense
from app.models.expenses import Expense, ExpenseCategory
from app.models.files import MediaType, StoredFile
from app.models.loans import Loan, LoanPayment, LoanShare
from app.models.notes import CarNote
from app.models.offers import Offer
from app.models.overhead import Overhead, OverheadAmountChange, OverheadCategory, Repeat
from app.models.paperwork import ChecklistItem, PaperworkItem
from app.models.users import LoginFailure, User, UserSession

__all__ = [
    "PURCHASED_STAGES",
    "VIN_PATTERN",
    "AlertKind",
    "AlertSnooze",
    "BidDefaults",
    "BidEstimate",
    "Car",
    "CarNote",
    "ChecklistItem",
    "DealerLicense",
    "Expense",
    "ExpenseCategory",
    "Loan",
    "LoanPayment",
    "LoanShare",
    "LoginFailure",
    "MediaType",
    "Offer",
    "Overhead",
    "OverheadAmountChange",
    "OverheadCategory",
    "PaperworkItem",
    "Repeat",
    "Stage",
    "StageChange",
    "StoredFile",
    "TitleType",
    "User",
    "UserSession",
]
