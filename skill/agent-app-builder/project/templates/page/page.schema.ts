import type {PageSchema, Params, Value} from '@recruitment/page/schema';
import {object} from '@recruitment/page/portable';

export const page = {
  asset_path: 'user-page', display_name: __TITLE__,
  description: 'Review a short passage and inspect its length and word count.',
  default_view: 'main', screen: 'user-page',
  invocation: {kind: 'page', target: 'recruitment', route: '/mf/user-page', handler: 'mf-page'},
  views: {main: {
    description: 'Enter a passage and read the live counts.',
    params: object('Passage.', {
      text: {type:'string', description:'Text to measure.', default:'', maxLength:1024,
        ui:{label:'Text',widget:'text',placeholder:'Enter your text'}},
    }),
    returns: object('Counts for the current text.', {
      characters: {type:'integer',minimum:0,description:'Unicode character count, including spaces.',ui:{label:'Characters'}},
      words: {type:'integer',minimum:0,description:'Number of whitespace-separated words.',ui:{label:'Words'}},
    }),
  }},
} as const satisfies PageSchema;
export type Input = Params<typeof page.views.main>;
export type Result = Value<typeof page.views.main.returns>;
