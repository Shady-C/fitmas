// Programs a fork might plausibly make. Not a test file itself (node --test skips it); the plan,
// progress and view suites run every one of them.
import { PROGRAM } from '../js/program.js';

const firstOf = (pattern) => PROGRAM.exercises.find((e) => e.pattern === pattern && e.tier === 1);

export const stubPrograms = () => [
  ['no light days', { ...PROGRAM, lightDays: [] }],
  ['no benchmark days', { ...PROGRAM, benchmarkDays: [] }],
  ['10 days, 2 phases', {
    ...PROGRAM, totalDays: 10, phases: PROGRAM.phases.slice(0, 2), lightDays: [6], benchmarkDays: [1, 10],
  }],
  ['no gentle pool', { ...PROGRAM, exercises: PROGRAM.exercises.filter((e) => e.pattern !== 'gentle') }],
  ['40 days', { ...PROGRAM, totalDays: 40 }],
  ['tiny pools', {
    ...PROGRAM,
    exercises: [...PROGRAM.patterns.map((p) => firstOf(p.id)), ...PROGRAM.exercises.filter((e) => e.pattern === 'hiit').slice(0, 2)],
  }],
  ['14 days, 3 voices', {
    ...PROGRAM, totalDays: 14, phaseLength: 7, phases: PROGRAM.phases.slice(0, 2), lightDays: [], benchmarkDays: [1],
    coach: { ...PROGRAM.coach, calm: PROGRAM.coach.clean },
  }],
];
