import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import ts from 'typescript'

// Fingerprints of the pre-S implementation, taken before editing these screens.
// TypeScript printing ignores formatting and preserves expressions/payloads/order.
// Login changeMode/finish now implement Yandex completion and are covered by
// behavior tests in LoginScreen.test.tsx instead of freezing their old bodies.
const baseline = {
  "app/(auth)/login.tsx": {
    "variables": {
      "credentialsSchema": "f956a63056696bffa77070f66e812ba60004cf16b67c7b1400d922eac0add7d1",
      "redirectUri": "569ea5fd9908d9417a19e85d35a517825250e82a1b69886440da177675abf30b",
      "startVk": "7f3407e9f6678bf7eb9a22bded3b8b26d006f9b63752728acbcb9b05a9fdf59e",
      "checkCall": "fead5e1ec84cdb4d2f36ed1d2dcc317d9a1d314e3f4522d9126fe24365209196",
      "sendSms": "cc9f5dbd6422e6d9eba5c045e423f900337506572dbe7f6317c55e47cb3def31",
      "checkSms": "e63a184b851832a70ae87e8a80f7343e0d1f8e1f55353040558a2efa2ed36b8f"
    },
    "effects": [
      "ca3367e85cb2a6abf19ab018c4c8055ec24c45dc7691e6432a42bc862b8b9e24",
      "df9ccfa1053040a5962923b1f16bf242350780b5e9a45cedce97703873895c22"
    ]
  },
  // 3468385a added activity validation, the activity profile payload and built-in contracts.
  // Preserve those handlers (including the new preset loader) in subsequent visual changes.
  "app/onboarding/index.tsx": {
    "variables": {
      "timeZones": "7c3da0d0266ae926afe9612f51dfdb5708f2588e4cd2da7cfca95bf50a576507",
      "loadPresets": "8cfaec337a5686c3b4a06cd0101eefe6f54daf9672732373ae88a84f86cd3e45",
      "next": "ebb8550f634ac654dd5d478eb70bedc357fe407d459f6f6d97a3c0b74d30cc0f",
      "finish": "5c14a30553a88e5ffe8f8bc8ca48c064617132254e38021e102262749ed01717"
    },
    "effects": [
      "992d9a2d2fb50a368495ccd8cb90b91241d69921d3f068761d14faf72ecfa91e",
      "2378e1e9589485fa21386eb0a57888ba3eeab2aa0a0f486b04d242c65d99e34c"
    ]
  },
  "app/sync/index.tsx": {
    "variables": {
      "load": "a2c9cb3f16ff1f4cf0deabd065ae35f92c00f51989eb45a938ae26aa2b397763",
      "sync": "a94c4c532b5d31bc41ccd09ce40d696cf264bd6884554182d6de41b5d9335687",
      "retryOperation": "bff7b3aaeca7447259f2faec95877014932000ad9f1ed39a4f7dee4e0a367c4d",
      "retryFile": "8990d96e39dbc835c36da879990847c8ac772ac5da11679ab8afecceab4f87ea",
      "decide": "5d0c67cf50901c34f7b7e6e965d9a271057558db9df521d6264679daaeaafe06"
    },
    "effects": [
      "8e35dda525ed5c647f52a29ed1006495cb461062c6f99d56f03559238c1d5011"
    ]
  },
  "app/_layout.tsx": {
    "variables": {},
    "effects": [
      "49316e2e322c66c0c4934a21820f282604dafafc39bed4d7442ab538ccdfed8e",
      "bea043bc7ab8373495a8da0d9b66f5dc73093c88b408f3ecf0a95e1b5caf0801"
    ]
  }
} as const

const printer = ts.createPrinter({ removeComments: true })
it.each(Object.entries(baseline))('%s: lifecycle and operation bodies match pre-S', (file, expected) => {
  const source = ts.createSourceFile(file, fs.readFileSync(path.resolve(__dirname, '../../../', file), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const variables: Record<string, string> = {}
  const effects: string[] = []
  const hash = (node: ts.Node) => crypto.createHash('sha256').update(printer.printNode(ts.EmitHint.Unspecified, node, source)).digest('hex')
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node)) {
      const name = node.name.getText(source)
      const baselineName = file === 'app/sync/index.tsx' && name === 'readLocalState' ? 'load' : name
      if (baselineName in expected.variables && !(file === 'app/sync/index.tsx' && name === 'load')) {
        variables[baselineName] = hash(node.initializer!)
      }
    }
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect') effects.push(hash(node))
    ts.forEachChild(node, visit)
  }
  visit(source)
  expect(variables).toEqual(expected.variables)
  // Auth now also reads public provider switches. Preferred phone verification
  // is covered behaviorally in LoginScreen.test.tsx, beyond the old visual-only S stage.
  // Root navigation now deliberately preserves external intents through login and
  // unlock; LayoutPresentation/NativeOpenScreen tests check that behavior.
  if (file === 'app/(auth)/login.tsx' || file === 'app/_layout.tsx') expect(effects).toEqual(expect.arrayContaining(expected.effects))
  else expect(effects).toEqual(expected.effects)
})
