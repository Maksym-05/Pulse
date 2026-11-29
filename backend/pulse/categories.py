"""Merchant Category Code (ISO 18245) -> spending category mapping.

Monobank returns an ``mcc`` for every card operation; we turn it into a small,
human-friendly set of categories that the agent and the UI share.
"""

from __future__ import annotations

CATEGORIES: dict[str, str] = {
    "groceries": "Продукти",
    "restaurants": "Кафе та ресторани",
    "coffee": "Кава",
    "taxi": "Таксі",
    "transport": "Транспорт",
    "fuel": "Пальне",
    "subscriptions": "Підписки",
    "shopping": "Покупки",
    "electronics": "Електроніка",
    "health": "Здоров'я",
    "beauty": "Краса",
    "entertainment": "Розваги",
    "travel": "Подорожі",
    "housing": "Житло",
    "utilities": "Комунальні та зв'язок",
    "education": "Освіта",
    "donations": "Донати",
    "transfers": "Перекази",
    "cash": "Готівка",
    "income": "Надходження",
    "other": "Інше",
}

# Ranges and single codes, checked in order.
_MCC_RULES: list[tuple[range, str]] = [
    (range(5411, 5412), "groceries"),
    (range(5422, 5423), "groceries"),
    (range(5441, 5442), "groceries"),
    (range(5451, 5452), "groceries"),
    (range(5462, 5463), "groceries"),
    (range(5499, 5500), "groceries"),
    (range(5811, 5813), "restaurants"),
    (range(5813, 5815), "coffee"),
    (range(4121, 4122), "taxi"),
    (range(4111, 4113), "transport"),
    (range(4131, 4132), "transport"),
    (range(4784, 4785), "transport"),
    (range(5541, 5543), "fuel"),
    (range(4899, 4900), "subscriptions"),
    (range(5815, 5819), "subscriptions"),
    (range(5732, 5733), "electronics"),
    (range(5045, 5046), "electronics"),
    (range(5310, 5312), "shopping"),
    (range(5600, 5700), "shopping"),
    (range(5300, 5310), "shopping"),
    (range(5331, 5332), "shopping"),
    (range(5399, 5400), "shopping"),
    (range(5912, 5913), "health"),
    (range(8011, 8100), "health"),
    (range(7230, 7231), "beauty"),
    (range(7298, 7299), "beauty"),
    (range(7832, 7833), "entertainment"),
    (range(7922, 7923), "entertainment"),
    (range(7991, 7998), "entertainment"),
    (range(3000, 3300), "travel"),
    (range(4511, 4512), "travel"),
    (range(7011, 7012), "travel"),
    (range(4814, 4815), "utilities"),
    (range(4900, 4901), "utilities"),
    (range(8211, 8300), "education"),
    (range(8398, 8399), "donations"),
    (range(4829, 4830), "transfers"),
    (range(6538, 6539), "transfers"),
    (range(6010, 6012), "cash"),
]


def category_for_mcc(mcc: int | None, amount: float | None = None) -> str:
    """Map an MCC to a category slug. Positive amounts without a card MCC are income."""
    if amount is not None and amount > 0:
        return "income"
    if mcc is None:
        return "other"
    for rng, cat in _MCC_RULES:
        if mcc in rng:
            return cat
    return "other"


CATEGORIES_EN = {
    "groceries": "Groceries", "restaurants": "Cafes & restaurants", "coffee": "Coffee", "taxi": "Taxi",
    "transport": "Transport", "fuel": "Fuel", "subscriptions": "Subscriptions", "shopping": "Shopping",
    "electronics": "Electronics", "health": "Health", "beauty": "Beauty", "entertainment": "Entertainment",
    "travel": "Travel", "housing": "Housing", "utilities": "Utilities & phone", "education": "Education",
    "donations": "Donations", "transfers": "Transfers", "cash": "Cash", "income": "Income", "other": "Other",
}


def label(slug: str) -> str:
    from .i18n import lang
    if lang() == "en":
        return CATEGORIES_EN.get(slug, slug)
    return CATEGORIES.get(slug, slug)
