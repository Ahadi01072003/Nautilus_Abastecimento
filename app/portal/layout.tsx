// Portal do cliente: estilos próprios, sem a barra lateral da área interna.
import type {Metadata} from 'next';
import './portal.css';

export const metadata:Metadata={title:'Portal do cliente · OceanPact',robots:{index:false,follow:false}};

export default function PortalLayout({children}:{children:React.ReactNode}){
 return children;
}
