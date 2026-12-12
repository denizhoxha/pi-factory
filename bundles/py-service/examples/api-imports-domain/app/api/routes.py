from app.domain.item import Item


def show() -> int:
    return Item(3).value
