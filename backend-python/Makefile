PORT ?= 8000

setup:
	/opt/homebrew/bin/python3.12 -m venv .venv
	.venv/bin/pip install -r requirements-dev.txt

run:
	.venv/bin/uvicorn app.main:app --port $(PORT)

test:
	.venv/bin/python -m pytest

# Needs the server running (make run) in another terminal.
contract:
	BASE_URL=http://localhost:$(PORT) npm test --prefix ../contract-tests

.PHONY: setup run test contract
