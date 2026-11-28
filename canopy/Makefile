PORT ?= 4173

.PHONY: run check

run:
	node server.js --port $(PORT)

check:
	node --check server.js shared/canopy.js shared/switcher.js
