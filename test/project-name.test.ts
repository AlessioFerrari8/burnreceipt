/**
 * What: tests for the name a project is shown under.
 * Why: only the last folder of a path is shown, and for a home folder that is the user name.
 */
import { describe, expect, it } from 'vitest';
import { projectName } from '../src/project-name';

describe('projectName', () => {
  it.each([
    '/home/alessio',
    '/home/alessio/',
    '/Users/alessio',
    '/root',
    'C:\\Users\\alessio',
    'c:/Users/alessio/',
    '/mnt/c/Users/alessio',
  ])('shows a home folder (%s) as ~, never as the user name', (path) => {
    expect(projectName(path)).toBe('~');
  });

  it.each([
    ['/home/alessio/Documents', 'Documents'],
    ['/home/alessio/code/PannOS', 'PannOS'],
    ['C:\\Users\\alessio\\Rila', 'Rila'],
    ['/srv/home/alessio', 'alessio'],
  ])('keeps the last folder of %s', (path, name) => {
    expect(projectName(path)).toBe(name);
  });
});
