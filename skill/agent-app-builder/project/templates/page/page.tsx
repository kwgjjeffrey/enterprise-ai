import React from 'react';
import {page, type Input, type Result} from './page.schema';
import {mountPage,usePageContext,usePageQuery} from '@recruitment/page';
import {AutoObject} from '@recruitment/page/fields';
import {Button,Card,PageShell,Loading,ErrorState} from '@recruitment/page/ui';
import './style.css';

export const mount = mountPage(Measure);
function Measure() {
  const context = usePageContext<Input,Result>();
  const measure = React.useCallback(async ({text}:Input) => ({
    characters: Array.from(text).length, words: text.match(/\S+/gu)?.length ?? 0,
  }), []);
  const query = usePageQuery(context,measure);
  return <PageShell title={context.page.title} description="Measure a passage as you type.">
    <Card>
      <AutoObject schema={page.views.main.params} value={query.params} onChange={patch=>context.accept(patch)}/>
      <div className="mt-5 flex items-center justify-between">
        {query.loading ? <Loading/> : query.error ? <ErrorState error={query.error} retry={query.retry}/> :
          <p role="status">{query.data?.characters} characters · {query.data?.words} words</p>}
        <Button variant="outline" disabled={!query.params.text} onClick={()=>context.accept({text:''})}>Clear</Button>
      </div>
    </Card>
  </PageShell>;
}
