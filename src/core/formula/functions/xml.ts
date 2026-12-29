// SPDX-License-Identifier: MIT
/** The function that reads a text in XML. */
import { toNumber } from '../text-number';
import { type FormulaValue, numberValue, textValue } from '../value';
import { readXml } from '../xpath/document';
import { Evaluation } from '../xpath/evaluate';
import { readXPath } from '../xpath/parser';
import { EACH, functionGroup, type FunctionDef } from './contract';
import { boundedGrid, gridOrScalar, NUM_ERR, textOf, VALUE_ERR } from './helpers';

const { defs, def } = functionGroup();

/** What a node holds, as a cell takes it when it is typed: a number or a date when it is one. */
function valueOf(text: string): FormulaValue {
  const trimmed = text.trim();
  const number = trimmed === '' ? null : toNumber(textValue(trimmed));
  return number === null ? textValue(trimmed) : numberValue(number);
}

def({
  name: 'FILTERXML',
  minArgs: 2,
  maxArgs: 2,
  signature: 'FILTERXML(xml, xpath)',
  example: '=FILTERXML("<a><b>1</b><b>2</b></a>", "//b")',
  category: 'text',
  perCell: EACH,
  dynamic: true,
  call: (args) => {
    const [xml, xpath] = args.map(textOf);
    if (!xml.ok || !xpath.ok) {
      return xml.ok ? (xpath as { error: FormulaValue }).error : xml.error;
    }
    const document = readXml(xml.s);
    const expression = document && readXPath(xpath.s);
    if (!expression) {
      return VALUE_ERR;
    }
    const evaluation = new Evaluation(document);
    const found = evaluation.find(expression);
    if (found === 'too-long') {
      return NUM_ERR;
    }
    return found === 'none' || found.length === 0
      ? VALUE_ERR
      : gridOrScalar(boundedGrid(found.map((node) => [valueOf(evaluation.textOf(node))])));
  },
});

export const XML_FUNCTIONS: readonly FunctionDef[] = defs;
