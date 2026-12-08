"""Вычисление вещественных выражений от x для графиков в сценариях."""

import ast
import math
import operator
from collections.abc import Callable

_BINARY = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Mod: operator.mod,
    ast.Pow: math.pow,
}
_UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}
_FUNCTIONS = {
    "abs": abs,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "sqrt": math.sqrt,
    "log": math.log,
    "exp": math.exp,
}


def _name(node: ast.expr) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == "np":
        return node.attr
    return ""


def _compile(node: ast.expr) -> Callable[[float], float]:
    if isinstance(node, ast.Constant) and type(node.value) in (int, float) and math.isfinite(node.value):
        value = float(node.value)
        return lambda x: value
    if isinstance(node, ast.Name) and node.id == "x":
        return float
    if _name(node) == "pi":
        return lambda x: math.pi
    if isinstance(node, ast.BinOp) and type(node.op) in _BINARY:
        left, right = _compile(node.left), _compile(node.right)
        op = _BINARY[type(node.op)]
        return lambda x: op(left(x), right(x))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY:
        operand = _compile(node.operand)
        unary = _UNARY[type(node.op)]
        return lambda x: unary(operand(x))
    if isinstance(node, ast.Call) and len(node.args) == 1 and not node.keywords:
        fn = _FUNCTIONS.get(_name(node.func))
        if fn is not None:
            arg = _compile(node.args[0])
            return lambda x: fn(arg(x))
    raise ValueError("график допускает числа, x, pi, арифметику и функции abs, sin, cos, tan, sqrt, log, exp")


def compile_plot(expression: object) -> Callable[[float], float]:
    """Разбирает числа, x, pi, операторы + - * / % ** и разрешённые функции."""
    if not isinstance(expression, str) or not expression.strip() or len(expression) > 256:
        raise ValueError("формула графика должна быть строкой от 1 до 256 символов")
    try:
        parsed = ast.parse(expression.strip(), mode="eval")
    except (SyntaxError, ValueError) as exc:
        raise ValueError("синтаксическая ошибка в формуле графика") from exc
    return _compile(parsed.body)
