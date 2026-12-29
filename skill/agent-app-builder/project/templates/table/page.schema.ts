import type {PageSchema, Params, Value} from '@recruitment/page/schema';
import {object} from '@recruitment/page/portable';

export const page = {
  asset_path:'user-page', display_name:__TITLE__, description:__DESCRIPTION__,
  default_view:'main', screen:'user-page',
  invocation:{kind:'page',target:'recruitment',route:'/mf/user-page',handler:'mf-page'},
  views:{main:{
    description:__DESCRIPTION__,__QUERY__
    params:object('Search the records.',{
      __PAGE__
      q:{type:'string',description:'__MATCH__',default:'',maxLength:__LENGTH__,
         ui:{label:'Search',widget:'search',placeholder:'Search records'}},
    }),
    returns:object('Matching records.',{
      rows:{type:'array',description:'Visible records.',items:object('Record.',__FIELDS__)},
    }),
  }},
} as const satisfies PageSchema;
export type Input = Params<typeof page.views.main>;
export type Result = Value<typeof page.views.main.returns>;
