import {SimpleImageAttachmentAdapter} from '@assistant-ui/react';
import {assertImageFile,IMAGE_TYPES} from './message-content';
/** assistant-ui owns pending previews, removal, send preparation and failure recovery. */
export class ChatImageAttachmentAdapter extends SimpleImageAttachmentAdapter {
  accept=IMAGE_TYPES.join(',');
  async add(state:{file:File}){assertImageFile(state.file);return super.add(state);}
}
