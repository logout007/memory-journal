// onnxruntime-react-native ships a legacy `unimodule.json`, so Expo autolinking treats it
// as an Expo module and never registers its React Native package. Declare it by hand.
module.exports = {
  dependencies: {
    'onnxruntime-react-native': {
      platforms: {
        android: {
          sourceDir: '../../node_modules/onnxruntime-react-native/android',
          packageImportPath: 'import ai.onnxruntime.reactnative.OnnxruntimePackage;',
          packageInstance: 'new OnnxruntimePackage()',
        },
        ios: null,
      },
    },
  },
};
