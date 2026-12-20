'use strict';
/** Server entry used by the desktop apps (Windows, macOS, Linux). The launcher sets MAXMIND_HOME, PORT, HOST and MAXMIND_DESKTOP_TOKEN. */
const path = require('path');
process.chdir(path.join(__dirname, '..'));
require('../scripts/ensure-env');
require('../server');
