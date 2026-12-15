import {store} from './store.js';
import {dataForModule} from './dataRequirements.js';
export async function loadDataView(module,load){
 const [render]=await Promise.all([load(),store.ensureCollections(dataForModule(module))]);
 return render;
}
