## What and why
Plan: docs/plans/___ (docs/plan.md line #__) · Criteria: ___ (e.g. UP-1, AC-3)

## Generated with an agent?  [ ] no  [ ] yes, human owner: @___

## Author (owner) checklist
- [ ] The diff only touches the files in the plan (or each exception is justified below)
- [ ] Each acceptance criterion has a test with its ID in the name; no test was skipped, deleted or weakened
- [ ] I ran the feature locally (docker compose) or on the preview, including an error case
- [ ] Every new external call exists in the installed version (I checked the definition)
- [ ] No catch swallows an error: failures are logged or propagated
- [ ] New routes check who can access the video (owner and *ready* status, AC-3, AC-4)
- [ ] No SQL built with strings, no secrets or content (titles, transcripts, questions, answers) in logs
- [ ] I didn't create a helper that already exists in api/src/lib
- [ ] No dead code, no outdated comments
- [ ] I can explain any line of this PR without opening the agent's chat

## Files outside the plan and why