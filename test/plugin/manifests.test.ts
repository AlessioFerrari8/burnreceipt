import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('plugin manifests', () => {
  const marketplace = JSON.parse(read('.claude-plugin/marketplace.json'));
  const plugin = JSON.parse(read('plugin/.claude-plugin/plugin.json'));
  const skill = read('plugin/skills/wrapped/SKILL.md');

  it('the marketplace lists the burnreceipt plugin from ./plugin', () => {
    expect(marketplace.name).toBe('burnreceipt');
    expect(marketplace.plugins).toEqual([
      expect.objectContaining({ name: 'burnreceipt', source: './plugin' }),
    ]);
  });

  it('plugin.json is version 0.2.0', () => {
    expect(plugin.name).toBe('burnreceipt');
    expect(plugin.version).toBe('0.2.0');
  });

  it('SKILL.md pins burnreceipt to the plugin version and hyperframes to 0.10.20', () => {
    expect(skill).toContain(`burnreceipt@${plugin.version}`);
    expect(skill).toContain('hyperframes@0.10.20');
    const burnVersions = new Set([...skill.matchAll(/burnreceipt@([\w.-]+)/g)].map((m) => m[1]));
    expect([...burnVersions]).toEqual([plugin.version]);
    const hfVersions = new Set([...skill.matchAll(/hyperframes@([\w.-]+)/g)].map((m) => m[1]));
    expect([...hfVersions]).toEqual(['0.10.20']);
  });

  it('the skill frontmatter is named wrapped', () => {
    const front = skill.match(/^---\n([\s\S]*?)\n---\n/);
    expect(front).not.toBeNull();
    expect(front?.[1]).toMatch(/^name: wrapped$/m);
    expect(front?.[1]).toMatch(/^description: .+/m);
  });
});
