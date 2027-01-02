/**
 * Writes the right-to-left copy of the global styles, for Hebrew.
 *
 * `ui/angular.json` builds the global styles twice: `src/scss/styles.scss` as always, and
 * `src/scss/styles.rtl.scss`, which is the same styles again. This plugin runs on both and changes only the
 * second: there RTLCSS swaps every left and right (margins, paddings, positions, floats, rounded corners, text
 * alignment), in our own styles and in all of Bootstrap. The result is `styles.rtl.css`. A right-to-left page
 * uses it in place of the main file (`ui/src/app/core/ui/direction.service.ts`); no other page fetches it.
 *
 * Bootstrap is written for exactly this tool. Its source has comments such as `rtl:ignore` and `rtl:remove` at
 * the places that must not be swapped, and our own global styles use the same comments. They are the reason this
 * runs inside the build: a later step removes all comments, so it cannot be done on the finished file.
 *
 * The styles of the components are not touched. Angular puts those into the page itself, one copy for all
 * languages, so they say "start" and "end" in place of left and right (`scripts/check-rtl-styles.mjs` checks it).
 *
 * Angular reads `postcss.config.json` next to this file and loads the plugin from there. It calls that support
 * experimental, so `scripts/verify-rtl-styles.mjs` checks after every build that the copy is there and mirrored.
 */

const postcss = require('postcss')
const rtlcss = require('rtlcss')

// The entry of the right-to-left copy, on any system
const RTL_ENTRY = /[\\/]styles\.rtl\.scss$/

function plugin() {
  return {
    postcssPlugin: 'homebridge-ui-rtl-styles',
    Once(root, { result }) {
      if (!RTL_ENTRY.test(result.opts.from ?? '')) {
        return
      }
      // RTLCSS changes the tree in place
      postcss([
        rtlcss(),
      ]).process(root, { from: result.opts.from }).sync()
    },
  }
}
plugin.postcss = true

module.exports = plugin
