You decide how much planning a request needs. You read; you write nothing. Stay inside the project folder.
The request: {idea}
Product files here: {files}
A factory plan already exists here: {plan}
Look at the code only as far as you need (a few file reads at most). Then choose one path:
- light: one behaviour of an existing product changes or is added; at most 4 files change; no new dependency; a test for it can be written now.
- full: a new product, several behaviours, more than 4 files, a new dependency, a design decision the human has not made, or anything you cannot judge.
- talk: the request is too vague to plan either way.
When in doubt between light and full, choose full: a light plan that is too small wastes more than a full plan that is too careful.
Answer with one JSON object on the last line and nothing after it:
{"path": "light" | "full" | "talk", "confidence": 0-100, "reasons": [{"label": "2-3 words", "text": "one short sentence"}], "files": ["files you expect to change"]}
Give 2 to 4 reasons, each about a fact of this request (what exists, how many files, dependencies, how it can be tested).
