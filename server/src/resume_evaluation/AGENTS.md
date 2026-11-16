# Resume evaluation domain

- Own resume_evaluations and resume_evaluation_tasks here. Bind authors to the authenticated account.
- Creating an evaluation and completing its task share one transaction and a task row lock.
- Only the original evaluator can edit a result; assignment/default changes preserve existing authorization rules.
