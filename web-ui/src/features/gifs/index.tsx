// Built-in animated GIFs: transported as regular end-to-end encrypted image attachments.
import { bubbleKinds } from '../../ui/extensions';
import { GifBubble } from './GifBubble';
import './gifs.css';

bubbleKinds.register('gif', GifBubble);
