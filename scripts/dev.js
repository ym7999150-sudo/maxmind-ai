'use strict';
// Cross-platform `npm run dev`: development server with the clearly-labelled MOCK provider enabled.
process.env.DEV_MOCK = '1';
require('./ensure-env');
require('../server');
