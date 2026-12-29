import React from 'react';
import {page, type Input, type Result} from './page.schema';
import {mountPage,usePageContext,usePageQuery} from '@recruitment/page';
import {AutoObject} from '@recruitment/page/fields';
import {AutoTable} from '@recruitment/page/read';
import {Button,Card,PageShell,Loading,ErrorState} from '@recruitment/page/ui';
__IMPORT__
import './style.css';

export const mount = mountPage(Records);
function Records() {
  const context = usePageContext<Input,Result>();
  const load = React.useCallback(async (params:Input__SIGNAL__) => {
    __LOAD__
    return {rows: rows__FILTER__};
  }, [context]);
  const {params,loading,error,data,retry} = usePageQuery(context,load);
  return <PageShell title={context.page.title}>
    <Card className="mb-5">
      <AutoObject schema={page.views.main.params} value={params} onChange={patch=>context.accept(patch)}/>
      <Button variant="outline" className="mt-3" disabled={loading} onClick={()=>retry()}>Refresh</Button>
    </Card>
    {loading ? <Loading/> : error ? <ErrorState error={error} retry={retry}/> : data &&
      <AutoTable field={page.views.main.returns.properties.rows} rows={data.rows} empty="No matching records."/>}
  </PageShell>;
}
