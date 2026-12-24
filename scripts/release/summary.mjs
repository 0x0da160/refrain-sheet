// SPDX-License-Identifier: MIT
// The result block on the run page of .github/workflows/manual-release.yml, in
// English and Japanese. To see one without running the workflow:
//
//   MODE=release CHECKS=success PR_NUMBER=42 RELEASE_TYPE=patch \
//     MERGE_SHA=abc123 VERSION_TAG=v0.5.1 node scripts/release/summary.mjs
//
// Every field arrives through the environment. The script imports no other
// file of the repository: the workflow's last job checks out this file only.

import { fileURLToPath } from 'node:url';

/**
 * @typedef {Record<string, string | undefined>} Fields
 * MODE, REASON_EN and REASON_JA come from scripts/release/eligibility.mjs.
 * CHECKS is how the dry run ended, and RELEASE_RESULT how the publishing jobs
 * did; each is empty before its turn.
 */

/**
 * How the run ended and what to do next, each as [English, Japanese].
 *
 * @param {Fields} fields
 * @returns {{ result: [string, string]; action: [string, string] }}
 */
export function outcome({ MODE, VERSION_TAG, REASON_EN, REASON_JA, CHECKS, RELEASE_RESULT }) {
  /** @type {[string, string]} */
  const stopped = ['stopped', '停止'];
  /** @type {[string, string]} */
  const passed = ['dry run passed', 'dry run成功'];
  if (MODE === 'stop') {
    return {
      result: stopped,
      action: [`${REASON_EN} Nothing was changed.`, `${REASON_JA} 変更は一切行っていません。`],
    };
  }
  if (MODE === 'already-released') {
    return {
      result: ['already released', '既にリリース済み'],
      action: [
        `None. This change already shipped in \`${VERSION_TAG}\`.`,
        `なし。この変更は \`${VERSION_TAG}\` で既にリリース済みです。`,
      ],
    };
  }
  if (RELEASE_RESULT === 'success') {
    return {
      result: ['released', 'リリース完了'],
      action: [
        'None. Confirm the Release and the Pages deployment above.',
        'なし。上記の Release と Pages のデプロイをご確認ください。',
      ],
    };
  }
  if (RELEASE_RESULT) {
    return {
      result: stopped,
      action: [
        'The release did not complete. Check the run log; no tag or Release was deleted or modified.',
        'リリースは完了しませんでした。実行ログを確認してください。タグや Release の削除・変更は行っていません。',
      ],
    };
  }
  if (MODE === 'complete') {
    return {
      result: passed,
      action: [
        'A tag exists without a GitHub Release. Re-run with dry_run unticked to finish publishing it.',
        'タグはありますが GitHub Release がありません。dry_run のチェックを外して再実行すると公開を完了します。',
      ],
    };
  }
  if (MODE === 'release' && CHECKS === 'success') {
    return {
      result: passed,
      action: [
        'Checks passed. Re-run with dry_run unticked to release.',
        '検証に成功しました。dry_run のチェックを外して再実行するとリリースします。',
      ],
    };
  }
  // The checks failed, or a step before them did. Never report success.
  return {
    result: stopped,
    action: [
      'Validation did not complete; see the run log. Nothing was changed.',
      '検証が完了しませんでした。実行ログを確認してください。変更は一切行っていません。',
    ],
  };
}

/**
 * @param {Fields} fields
 * @returns {string} Markdown
 */
export function summary(fields) {
  const { result, action } = outcome(fields);
  const code = (value, missing) => (value ? `\`${value}\`` : missing);
  const { PR_NUMBER, RELEASE_TYPE, MERGE_SHA, VERSION_TAG, RELEASE_URL, PAGES_URL } = fields;
  return `## English

### Release result
- PR: ${PR_NUMBER ? `#${PR_NUMBER}` : 'unknown'}
- Release type: ${code(RELEASE_TYPE, 'unknown')}
- Source commit: ${code(MERGE_SHA, 'not resolved')}
- Result: ${result[0]}
- Version/tag: ${code(VERSION_TAG, 'not determined')}
- GitHub Release: ${RELEASE_URL || 'not created'}
- Pages: ${PAGES_URL || 'not deployed'}
- Required action: ${action[0]}

## 日本語

### リリースの結果
- PR: ${PR_NUMBER ? `#${PR_NUMBER}` : '不明'}
- リリース種別: ${code(RELEASE_TYPE, '不明')}
- ソースコミット: ${code(MERGE_SHA, '未解決')}
- 結果: ${result[1]}
- バージョン／タグ: ${code(VERSION_TAG, '未確定')}
- GitHub Release: ${RELEASE_URL || '未作成'}
- Pages: ${PAGES_URL || '未デプロイ'}
- 必要な対応: ${action[1]}
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(summary(process.env));
