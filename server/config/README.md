# Office configuration

`offices.json` is the building list used by interview scheduling. The default list is empty until real offices are supplied. To override it, set `ATS_OFFICES_FILE` to an absolute JSON file path and restart ATS. Invalid or duplicate building, floor, or room names fail startup.

```json
[
  {
    "name": "Example building",
    "address": "Example street address",
    "floors": [
      { "name": "Floor 1", "rooms": ["Meeting room A", "Meeting room B"] }
    ]
  }
]
```

The authenticated API exposes the list at `GET /api/config/offices`. Interview arrangements persist the selected names and venue, so later configuration changes do not erase historical locations. Human interview minutes are saved separately on an arrangement and remain editable after feedback is submitted. AI transcription and video interviews are placeholders.
