from app.service.prices import total


def show() -> int:
    return total(1, 2)
