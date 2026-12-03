// Copyright The Docker Agent Action authors
// SPDX-License-Identifier: Apache-2.0

/**
 * Guards the model pinned by each bundled review agent config.
 *
 * The reply agents have no `model` input that could override their YAML
 * (review-pr/reply/action.yml and review-pr/mention-reply/action.yml pass only
 * the agent file), so a retired model in the YAML breaks every reply.
 * Anthropic retired claude-sonnet-4-5 on 2026-11-30:
 * https://platform.claude.com/docs/en/about-claude/model-deprecations
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const AGENTS_DIR = resolve(import.meta.dirname, '../../../review-pr/agents');
const RETIRED_ANTHROPIC_MODELS = ['claude-sonnet-4-5'];

const agentFiles = readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.yaml'));

function pinnedModels(source: string): string[] {
  return [...source.matchAll(/^\s+model:\s*(claude-[\w.-]+)\s*$/gm)].map((m) => m[1]);
}

describe('bundled agent models', () => {
  it('finds the agent configs', () => {
    expect(agentFiles).toContain('pr-review-reply.yaml');
    expect(agentFiles).toContain('pr-review-mention-reply.yaml');
  });

  it.each(agentFiles)('%s does not pin a retired Anthropic model', (file) => {
    const models = pinnedModels(readFileSync(resolve(AGENTS_DIR, file), 'utf-8'));
    for (const model of models) {
      expect(RETIRED_ANTHROPIC_MODELS).not.toContain(model.replace(/-\d{8}$/, ''));
    }
  });
});
