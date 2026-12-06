const assert = require('node:assert/strict')
const test = require('node:test')
const configure = require('../app.config')
const easProfiles = require('../eas.json').build
const withVedeloDevice = require('./withVedeloDevice')

const installPermission = 'android.permission.REQUEST_INSTALL_PACKAGES'
const installPermissionShorthand = 'REQUEST_INSTALL_PACKAGES'
const unrelatedPermission = 'android.permission.RECORD_AUDIO'
const unrelatedBlockedPermission = 'android.permission.READ_CALL_LOG'

function setEnv(t, name, value) {
  const previous = process.env[name]
  t.after(() => {
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  })
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

for (const [profile, variant, expectedChannel] of [
  ['local APK', undefined, 'apk'],
  ['development APK', 'development', 'apk'],
  ['production-apk', undefined, 'eas-apk'],
  ['production', undefined, 'play'],
]) {
  test(`${profile} declares only the APK install permission policy for its update channel`, (t) => {
    setEnv(t, 'APP_VARIANT', variant)
    setEnv(t, 'VEDELO_ANDROID_UPDATE_CHANNEL', easProfiles[profile]?.env?.VEDELO_ANDROID_UPDATE_CHANNEL)
    const androidInput = {
      permissions: [unrelatedPermission, installPermissionShorthand, installPermission],
      blockedPermissions: [unrelatedBlockedPermission, installPermissionShorthand, installPermission],
    }

    const result = configure({ config: { android: androidInput } })

    assert.equal(result.extra.androidUpdateChannel, expectedChannel)
    assert.deepEqual(result.android.permissions, [
      unrelatedPermission,
      ...(expectedChannel === 'play' ? [] : [installPermission]),
    ])
    assert.deepEqual(result.android.blockedPermissions, [
      unrelatedBlockedPermission,
      ...(expectedChannel === 'play' ? [installPermission] : []),
    ])
    assert.equal(androidInput.permissions.length, 3)
    assert.equal(androidInput.blockedPermissions.length, 3)
  })
}

test('APK prebuild re-enables installation after an incremental Play prebuild', async (t) => {
  setEnv(t, 'APP_VARIANT', undefined)
  setEnv(t, 'VEDELO_ANDROID_UPDATE_CHANNEL', 'apk')
  setEnv(t, 'RUSTORE_PUSH_PROJECT_ID', undefined)
  const config = withVedeloDevice(configure({ config: {} }))
  const result = await config.mods.android.manifest({
    ...config,
    modRequest: {},
    modResults: {
      manifest: {
        $: {},
        application: [{}],
        'uses-permission': [{ $: { 'android:name': installPermission, 'tools:node': 'remove' } }],
      },
    },
  })
  assert.deepEqual(
    result.modResults.manifest['uses-permission'].filter((entry) => entry.$['android:name'] === installPermission),
    [{ $: { 'android:name': installPermission } }]
  )
})
