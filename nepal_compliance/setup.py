# Shim for environments without flit; the canonical build backend is flit_core
# (see pyproject.toml). `pip install -e .` prefers pyproject.toml automatically.
from setuptools import setup

setup(
    name="nepal_compliance",
    version="1.0.0",
    description="Nepal compliance suite for ERPNext and Frappe HR",
)
