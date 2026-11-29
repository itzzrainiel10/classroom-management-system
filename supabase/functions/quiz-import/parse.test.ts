// Run: node --experimental-strip-types --test supabase/functions/quiz-import/parse.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dedupe, parseRows, parseText } from './parse.ts';

test('numbered multiple choice with Answer: lines', () => {
  const { questions } = parseText(`
Quiz 1 – HTML Basics
Directions: choose the best answer.

1. What does HTML stand for?
A. Hyper Text Markup Language
B. High Text Machine Language
C. Hyperlink Text Mark Language
D. Home Tool Markup Language
Answer: A

2) Which tag makes a link? (2 pts)
a) <p>
b) <a>
c) <h1>
Ans: b
`);
  assert.equal(questions.length, 2);
  assert.equal(questions[0].type, 'multiple_choice');
  assert.equal(questions[0].prompt, 'What does HTML stand for?');
  assert.equal(questions[0].choices.length, 4);
  assert.equal(questions[0].correct_index, 0);
  assert.deepEqual(questions[0].warnings, []);
  assert.equal(questions[1].correct_index, 1);
  assert.equal(questions[1].points, 2);
  assert.equal(questions[1].prompt, 'Which tag makes a link?');
});

test('asterisk-marked correct choice and inline choices', () => {
  const { questions } = parseText(`1. Capital of the Philippines?
A. Cebu
*B. Manila
C. Davao
2. 2 + 2 = ?  A. 3  B. 4  C. 5
Answer: B`);
  assert.equal(questions[0].correct_index, 1);
  assert.equal(questions[0].choices[1], 'Manila');
  assert.equal(questions[1].prompt, '2 + 2 = ?');
  assert.deepEqual(questions[1].choices, ['3', '4', '5']);
  assert.equal(questions[1].correct_index, 1);
});

test('answer given as choice text', () => {
  const { questions } = parseText(`1. Largest planet?\na. Mars\nb. Jupiter\nAnswer: Jupiter`);
  assert.equal(questions[0].correct_index, 1);
});

test('sections set the type and points; answer key at the end', () => {
  const { questions } = parseText(`
I. Multiple Choice
1. CSS stands for?
A. Cascading Style Sheets
B. Creative Style System

II. True or False (2 points each)
2. HTML is a programming language.
3. CSS styles web pages.

III. Identification
4. The tag used for the largest heading.

IV. Essay (10 pts)
5. Explain the box model.

Answer Key
1. A  2. False  3. True
4. h1 / <h1>
`);
  assert.equal(questions.length, 5);
  assert.equal(questions[0].correct_index, 0);
  assert.equal(questions[1].type, 'true_false');
  assert.equal(questions[1].answer.value, false);
  assert.equal(questions[1].points, 2);
  assert.equal(questions[2].answer.value, true);
  assert.equal(questions[3].type, 'identification');
  assert.deepEqual(questions[3].answer.accepted, ['h1', '<h1>']);
  assert.equal(questions[4].type, 'essay');
  assert.equal(questions[4].points, 10);
});

test('type detection without sections', () => {
  const { questions } = parseText(`1. True or False: The sun is a star.
Answer: True
2. Who wrote Noli Me Tangere?
Answer: Jose Rizal
3. Explain why the sky is blue.
4. [Short answer] What is the purpose of a <meta> tag?
Answer: It gives information about the page to browsers and search engines
5. Water boils at 100°C at sea level.
Answer: T`);
  assert.deepEqual(questions.map((q) => q.type), ['true_false', 'identification', 'essay', 'short_answer', 'true_false']);
  assert.equal(questions[0].prompt, 'The sun is a star.');
  assert.equal(questions[4].answer.value, true);
});

test('Filipino answers and missing answers produce warnings', () => {
  const { questions } = parseText(`1. Ang araw ay isang bituin.\nSagot: Tama\n2. Ano ang pambansang hayop?`);
  assert.equal(questions[0].type, 'true_false');
  assert.equal(questions[0].answer.value, true);
  assert.equal(questions[1].type, 'identification');
  assert.ok(questions[1].warnings.length > 0);
});

test('multiple choice without a findable answer is flagged, not guessed', () => {
  const { questions } = parseText(`1. Pick one\nA. x\nB. y`);
  assert.equal(questions[0].correct_index, null);
  assert.ok(questions[0].warnings.some((w) => /correct answer/i.test(w)));
});

test('unnumbered questions separated by blank lines', () => {
  const { questions } = parseText(`What is 5 x 5?\nA. 10\nB. 25\nAnswer: B\n\nName the closing tag of <div>.\nAnswer: </div>`);
  assert.equal(questions.length, 2);
  assert.equal(questions[0].correct_index, 1);
  assert.equal(questions[1].type, 'identification');
});

test('multi-line question text', () => {
  const { questions } = parseText(`1. Read the code:\nlet x = 2;\nWhat is x * 3?\nA. 5\nB. 6\nAnswer: B`);
  assert.match(questions[0].prompt, /let x = 2; What is x \* 3\?/);
});

test('modified true or false with correction', () => {
  const { questions } = parseText(`Modified True or False\n1. The heart has three chambers.\nAnswer: False - four`);
  assert.equal(questions[0].type, 'modified_true_false');
  assert.equal(questions[0].answer.value, false);
  assert.deepEqual(questions[0].answer.accepted, ['four']);
});

test('short numbered questions with a type prefix are questions, not section headers', () => {
  const { questions } = parseText(`1. True or False: Fish swim.\nAnswer: T\n2. Essay: Your dream.\n3. Identification: Father of computers\nAnswer: Charles Babbage\nB. Multiple Choice\n4. Who is the hero?\nA. Rizal\nB. Bonifacio\nAnswer: A`);
  assert.deepEqual(questions.map((q) => q.type), ['true_false', 'essay', 'identification', 'multiple_choice']);
  assert.equal(questions[0].prompt, 'Fish swim.');
  assert.equal(questions[3].correct_index, 0);
});

test('nothing recognisable gives a clear warning', () => {
  const res = parseText('   ');
  assert.equal(res.questions.length, 0);
  assert.ok(res.warnings[0].includes('No questions were found'));
});

test('spreadsheet with header row', () => {
  const rows = [
    ['No.', 'Question', 'Type', 'Choice A', 'Choice B', 'Choice C', 'Answer', 'Points'],
    ['1', 'HTML stands for?', 'MC', 'Hyper Text Markup Language', 'Home Tool', 'High Text', 'A', '2'],
    ['2', 'CSS is a language for styling.', 'TF', '', '', '', 'True', ''],
    ['3', 'Explain semantic HTML.', 'Essay', '', '', '', '', '10'],
    ['', '', '', '', '', '', '', ''],
    ['4', 'Largest heading tag?', 'Identification', '', '', '', 'h1', ''],
  ];
  const { questions } = parseRows(rows, 'quiz.xlsx');
  assert.equal(questions.length, 4);
  assert.equal(questions[0].correct_index, 0);
  assert.equal(questions[0].points, 2);
  assert.equal(questions[1].type, 'true_false');
  assert.equal(questions[2].type, 'essay');
  assert.equal(questions[2].points, 10);
  assert.equal(questions[3].source, 'quiz.xlsx, row 6');
});

test('spreadsheet without headers is read like text', () => {
  const rows = [['1. What is 1+1?'], ['A. 1'], ['B. 2'], ['Answer: B']];
  const { questions } = parseRows(rows, 'q.csv');
  assert.equal(questions[0].correct_index, 1);
});

test('dedupe across sources and against existing questions', () => {
  const a = parseText('1. What is HTML?\nAnswer: a markup language\n2. what is  html ?\nAnswer: x').questions;
  const b = parseText('1. What is CSS?\nAnswer: styles').questions;
  const { questions, duplicates } = dedupe([...a, ...b], ['What is CSS?']);
  assert.equal(questions.length, 1);
  assert.equal(duplicates.length, 2);
});

test('Word auto-numbered lists, nested choices and bold answers', async () => {
  const { htmlToQuizText } = await import('./extract.ts');
  const html = '<p>Quiz 1</p><ol><li>What is HTML?<ol><li>A style language</li><li><strong>A markup language</strong></li></ol></li><li>Which is a tag?<ol><li><strong>&lt;p&gt;</strong></li><li>p</li></ol></li></ol>'
    + '<p>3. Capital of France?</p><ol><li>Paris</li><li>Rome</li></ol><p>Answer: A</p>'
    + '<ol><li>The sun is a star.</li></ol><p>Answer: True</p>'
    + '<table><tr><td>Question</td><td>Answer</td></tr><tr><td>Largest ocean?</td><td>Pacific</td></tr></table>';
  const { text, tables } = htmlToQuizText(html);
  const res = parseText(text, 'quiz.docx');
  assert.deepEqual(res.questions.map((q) => q.prompt), ['What is HTML?', 'Which is a tag?', 'Capital of France?', 'The sun is a star.']);
  assert.equal(res.questions[0].correct_index, 1);
  assert.equal(res.questions[1].choices[0], '<p>');
  assert.equal(res.questions[1].correct_index, 0);
  assert.equal(res.questions[2].correct_index, 0);
  assert.equal(res.questions[3].type, 'true_false');
  assert.equal(tables.length, 1);
  assert.equal(parseRows(tables[0], 'quiz.docx table').questions[0].answer.accepted?.[0], 'Pacific');
});

test('PDF text items are rebuilt into lines', async () => {
  const { pdfItemsToLines } = await import('./extract.ts');
  const lines = pdfItemsToLines([
    { str: '1. What is 2+2?', transform: [1, 0, 0, 1, 50, 700] },
    { str: 'A. 3', transform: [1, 0, 0, 1, 60, 680] },
    { str: ' ', transform: [1, 0, 0, 1, 70, 680] },
    { str: 'B. 4', transform: [1, 0, 0, 1, 60, 660], hasEOL: true },
    { str: 'Answer: B', transform: [1, 0, 0, 1, 50, 640] },
  ]);
  assert.deepEqual(lines, ['1. What is 2+2?', 'A. 3', 'B. 4', 'Answer: B']);
  assert.equal(parseText(lines.join('\n')).questions[0].correct_index, 1);
});

test('when every choice is marked (e.g. all bold) the answer is left for the instructor', () => {
  const { questions } = parseText('1. Pick\n*A. x\n*B. y');
  assert.equal(questions[0].correct_index, null);
});

test('separate answer key with a long heading, "1 B — text" entries, page labels and wrapped answers', () => {
  const { questions } = parseText(`Page 1
PART I — MULTIPLE CHOICE (Questions 1–2)
1. Which planet is red?
A. Venus
B. Mars
Page 2
2. Largest ocean?
A. Atlantic
B. Pacific
PART II — TRUE OR FALSE (Questions 3–4)
3. The Earth revolves around the Sun.
4. Sound travels through a vacuum.
PART III — SHORT ANSWER (Questions 5)
5. Give two renewable energy sources.
PART IV — ESSAY (Questions 6)
6. Explain why time management matters.
Page 3
ANSWER KEY / SUGGESTED ANSWERS
Instructor copy • accept other answers.
No. Answer / Suggested Response
1 B — Mars
2 B — Pacific
3 True
4 False — Sound needs a medium.
5 Examples: solar and wind. Other valid examples include hydropower, or biomass.
6 Sample answer: It helps students balance work and rest.
It also reduces stress.
Suggested grading note: use a rubric.`);
  assert.equal(questions.length, 6);
  assert.deepEqual(questions.map((q) => q.correct_index).slice(0, 2), [1, 1]);
  assert.deepEqual(questions[0].choices, ['Venus', 'Mars']);
  assert.equal(questions[2].answer.value, true);
  assert.equal(questions[3].answer.value, false);
  assert.equal(questions[4].type, 'short_answer');
  assert.equal(questions[4].answer.check, 'manual');
  assert.equal(questions[4].answer.accepted?.length, 1);
  assert.equal(questions[5].answer.guide, 'It helps students balance work and rest. It also reduces stress.');
  assert.ok(questions.every((q) => q.warnings.length === 0));
});

test('"Answer key:" with answers on the same line', () => {
  const { questions } = parseText('1. 1+1?\nA. 1\nB. 2\n2. 2+2?\nA. 4\nB. 5\nAnswer key: 1. B 2. A');
  assert.deepEqual(questions.map((q) => q.correct_index), [1, 0]);
});

test('Word answer key written as an auto-numbered list restarts at 1', async () => {
  const { htmlToQuizText } = await import('./extract.ts');
  const html = '<ol><li>Q one?<ol><li>x</li><li>y</li></ol></li><li>Q two?<ol><li>x</li><li>y</li></ol></li></ol><p>Answer Key</p><ol><li>B</li><li>A</li></ol>';
  const res = parseText(htmlToQuizText(html).text);
  assert.deepEqual(res.questions.map((q) => q.correct_index), [1, 0]);
});
