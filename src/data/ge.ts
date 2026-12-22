import type { AllGroup, CatCourse, PoolGroup } from '@/engine/types';

/**
 * General education for every major except Computer Science, from the "General Education" section of each catalog.
 * Two versions: 15 courses that major courses may also fill (up to 2025/26), then 17 that they may not (2026/27).
 */
export interface GeneralEducation { fixed: CatCourse[]; pools: PoolGroup[]; page: number }

const ge = (courses: CatCourse[]): CatCourse[] => courses;

// "Any current student will be permitted to take Functional English to fulfil the WRCM 101 requirement and/or
// Expository Writing to fulfill WRCM 102" (2026/27 catalog). WRCM itself is no longer offered.
const BEFORE = ge([
  { code: 'UNIV 100', title: 'Foundations of University Education', credits: 3 },
  { code: 'WRCM 101', title: 'Writing and Communication I', credits: 3, alt: 'ENGL 106' },
  { code: 'WRCM 102', title: 'Writing and Communication II', credits: 3, prereq: ['WRCM 101'], alt: 'ENGL 108' },
  { code: 'URDU 101', title: 'Communicative Urdu', credits: 3 },
  { code: 'ISLM 101', title: 'Islamic Education', credits: 3, alt: 'CRST 152' },
  { code: 'PKST 101', title: 'Pakistan Studies', credits: 3 },
]);

const HUMANITIES = ['ENGL', 'LING', 'HIST', 'MCOM', 'PHIL', 'ISLM', 'CRST', 'URDU', 'ARTS', 'MUSC', 'CHIN', 'FREN', 'GRMN', 'KORN', 'SPAN'];
const SCIENCE = ['BIOL', 'CHEM', 'PHYS', 'ENVR'];

const poolsBefore = (science: string[]): PoolGroup[] => [
  { id: 'hum', label: 'Humanities', kind: 'pool', need: 2, credits: 3, slotLabel: 'Humanities elective', depts: HUMANITIES, shared: true },
  { id: 'soc', label: 'Social sciences', kind: 'pool', need: 2, credits: 3, slotLabel: 'Social science', depts: ['BUSN', 'ECON', 'EDUC', 'GEOG', 'PLSC', 'PSYC', 'SOCL'], shared: true },
  { id: 'lab', label: 'Science labs', kind: 'pool', need: 2, credits: 4, lab: true, slotLabel: 'Science lab', depts: science, shared: true, distinct: true },
  { id: 'gemath', label: 'Mathematics', kind: 'pool', need: 1, credits: 3, slotLabel: 'Mathematics course', depts: ['MATH'], shared: true },
  { id: 'gecomp', label: 'Computer science', kind: 'pool', need: 1, credits: 3, slotLabel: 'Computing course', depts: ['CSCS', 'COMP'], shared: true },
  { id: 'gesci', label: 'Science or mathematics', kind: 'pool', need: 1, credits: 3, slotLabel: 'Science or mathematics course', depts: [...science, 'MATH', 'STAT', 'CSCS', 'COMP'], plus: ['PHIL 221'], shared: true },
];

const NOW = ge([
  { code: 'UNIV 100', title: 'Foundations of University Education', credits: 3 },
  { code: 'ENGL 106', title: 'Functional English', credits: 3 },
  { code: 'ENGL 108', title: 'Expository Writing', credits: 3, prereq: ['ENGL 106'] },
  { code: 'URDU 101', title: 'Communicative Urdu', credits: 3 },
  { code: 'ISLM 101', title: 'Islamic Education', credits: 2, alt: 'CRST 152' },
  { code: 'ISLM 100A', title: "Fehm-e-Qur'an I", credits: 1 },
  { code: 'ISLM 100B', title: "Fehm-e-Qur'an II", credits: 1, prereq: ['ISLM 100A'] },
  { code: 'UNIV 200', title: 'Critical Thinking, Ethics, and AI', credits: 3 },
  { code: 'PKST 101', title: 'Pakistan Studies', credits: 2 },
  { code: 'PKST 103', title: 'Ideology & Constitution of Pakistan', credits: 2 },
  { code: 'SOCL 104', title: 'Civics & Community Engagement', credits: 2 },
  // Basic or advanced, by FEAT score.
  { code: 'MATH 109', title: 'Quantitative Reasoning I', credits: 3, alt: 'MATH 108' },
  { code: 'MATH 113', title: 'Quantitative Reasoning II', credits: 3, prereq: ['MATH 109/MATH 108'], alt: 'MATH 112' },
  { code: 'CSCS 100', title: 'Applications of ICT', credits: 3, alt: 'CSCS 101' },
  { code: 'BUSN 220', title: 'Entrepreneurship', credits: 2 },
]);

const POOLS_NOW: PoolGroup[] = [
  { id: 'hum', label: 'Arts & humanities', kind: 'pool', need: 1, credits: 3, slotLabel: 'Humanities elective', depts: HUMANITIES },
  { id: 'soc', label: 'Social sciences', kind: 'pool', need: 1, credits: 3, slotLabel: 'Social science', depts: ['ECON', 'EDUC', 'GEOG', 'PLSC', 'PSYC', 'SOCL'] },
  { id: 'lab', label: 'Natural sciences', kind: 'pool', need: 2, credits: 3, lab: true, slotLabel: 'Science lab', depts: SCIENCE },
];

export const GE: Record<string, GeneralEducation> = {
  '2023-24': { fixed: BEFORE, pools: poolsBefore(SCIENCE), page: 20 },
  '2024-25': { fixed: BEFORE, pools: poolsBefore([...SCIENCE, 'PHRM']), page: 31 },
  '2025-26': { fixed: BEFORE, pools: poolsBefore([...SCIENCE, 'PHRM']), page: 40 },
  '2026-27': { fixed: NOW, pools: POOLS_NOW, page: 44 },
};

export const geGroup = (courses: CatCourse[]): AllGroup => ({ id: 'ge', label: 'General education', kind: 'all', courses });
