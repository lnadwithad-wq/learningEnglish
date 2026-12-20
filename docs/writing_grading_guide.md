# Writing & Analytical Prose Grader Specification (C1–C2)

See full specification in this document — implemented in `src/utils/writingGrader.ts` and `src/components/WritingFeedbackBox.tsx`.

## Modes
1. **Mode A (`writing_sentence`)**: Batched Check All for Rewrites, Transfers, and Construct Practice (4 statuses: `accurate`, `works_missing_target`, `needs_polish`, `missing`). Checks grammar, punctuation, collocations, C1–C2 written register, and prompt/key-word/construct requirement. Zero manual self-check; feeds `writingReviewQueue` (fresh-test flip cards matching Speaking Review Cards).
2. **Mode B (`writing_paragraph`)**: Extended Paragraph & Essay grading in `LongTextEditor` (Task & Logic, Cohesion & Flow, Grammar & Collocation fixes, Precision Upgrades, Target Expression check) + personal **My Grading Notes** box per card.
3. **Mode C (Speaking in Writing Units)**: Simultaneous single-button `MediaRecorder` + Web Speech live transcription + Gemini Speaking Prompt evaluation.
