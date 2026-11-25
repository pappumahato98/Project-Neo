# Nepal Compliance custom image - the frappe_docker "custom apps" image way:
# start from the official ERPNext v15 image and add the two apps this stack
# needs on top of it: Frappe HR (hrms, a hard requirement of nepal_compliance)
# and nepal_compliance itself.
#
# Build (the app directory is the build context; from the repository root):
#
#   docker build -t nepal_compliance:v15 -f nepal_compliance/Dockerfile nepal_compliance/
#
# The image keeps the base image's entrypoint and default commands, so it is a
# drop-in replacement for frappe/erpnext:v15 in any frappe_docker-style compose
# file (see compose.yaml next to this Dockerfile).
FROM frappe/erpnext:v15

USER frappe

WORKDIR /home/frappe/frappe-bench/apps

# Frappe HR is not part of the stock image.
# NOTE: this clone needs network access at build time.
RUN git clone --branch version-15 --depth 1 https://github.com/frappe/hrms

# Bring in the app source (build context = this directory).
COPY --chown=frappe:frappe . /home/frappe/frappe-bench/apps/nepal_compliance

WORKDIR /home/frappe/frappe-bench

# Install both apps into the bench environment.
RUN bench pip install -e apps/hrms -e apps/nepal_compliance

# Build desk assets. The base image ships frappe/erpnext assets already built;
# hrms and nepal_compliance still need theirs, otherwise their desk UI breaks.
RUN bench build --app hrms \
 && bench build --app nepal_compliance
