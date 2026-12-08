
//@ts-check

'use strict';

const path = require('path');

/**@type {import('webpack').Configuration}*/
const config = {
  target: 'node', // vscode extensions run in a Node.js-context 📖 -> https://webpack.js.org/configuration/node/

  entry: './src/extension.ts', // the entry point of this extension, 📖 -> https://webpack.js.org/configuration/entry-context/
  output: {
    // the bundle is stored in the 'dist' folder (check package.json), 📖 -> https://webpack.js.org/configuration/output/
    path: path.resolve(__dirname, 'dist'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2',
    devtoolModuleFilenameTemplate: '../[resource-path]'
  },
  devtool: 'source-map',
  externals: {
    vscode: 'commonjs vscode' // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed, 📖 -> https://webpack.js.org/configuration/externals/
  },
  resolve: {
    // support reading TypeScript and JavaScript files, 📖 -> https://github.com/TypeStrong/ts-loader
    extensions: ['.ts', '.js'],
    modules: [
      path.resolve(__dirname, 'node_modules'),
      path.resolve(__dirname, '../js-tts-wrapper-win/node_modules')
    ]
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'ts-loader'
          }
        ]
      }
    ]
  },
  plugins: [
    {
      // Eye tracking: lamejs (LGPL-3.0) converts WAV output (e.g. SAPI) to MP3. It is shipped unchanged as a
      // separate file and loaded at runtime instead of being bundled.
      apply(compiler) {
        compiler.hooks.afterEmit.tap('CopyLamejs', () => {
          const fs = require('fs');
          const dir = path.resolve(__dirname, 'dist', 'lamejs');
          fs.mkdirSync(dir, { recursive: true });
          for (const f of ['lame.min.js', 'LICENSE']) {
            fs.copyFileSync(path.resolve(__dirname, 'node_modules', 'lamejs', f), path.join(dir, f));
          }
        });
      }
    }
  ]
};
module.exports = config;