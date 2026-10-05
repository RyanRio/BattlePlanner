import { createInterface } from 'node:readline/promises';

export interface ResearchAnswer { question: string; answer: string }

export async function collectResearchAnswers(questions: string[], ask: (question: string) => Promise<string>): Promise<ResearchAnswer[] | undefined> {
  if (!questions.length) return undefined;
  const answers: ResearchAnswer[] = [];
  for (const question of questions) {
    const answer = (await ask(`${question}\nAnswer (Enter to defer this task): `)).trim();
    if (!answer) return undefined;
    answers.push({ question, answer });
  }
  return answers;
}

export async function promptResearchInput(questions: string[], enabled: boolean): Promise<ResearchAnswer[] | undefined> {
  if (!enabled || !process.stdin.isTTY || !process.stdout.isTTY) {
    if (questions.length) console.log(`Input needed:\n${questions.map((question) => `- ${question}`).join('\n')}`);
    return undefined;
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try { return await collectResearchAnswers(questions, (question) => terminal.question(question)); }
  finally { terminal.close(); }
}
