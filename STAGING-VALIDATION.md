# Isolated MailOS staging validation

This branch is a temporary, isolated deployment for validating the quota and navigation patch in PR #29.
Do not merge this branch into main. The build must pass prepare-stage-build.mjs and use only the separately configured staging database and storage.
No production data, credentials, email routing, or sending are present. The test database contains synthetic records only.
