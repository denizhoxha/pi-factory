from app.domain.item import Item


def total(a: int, b: int) -> int:
    return Item(a).value + b
