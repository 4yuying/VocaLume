                // Recompute confirmed tokens together in this lane only. Leave
                // the last token as a separate, serial scoring step. Never
                // sample from the replayed prefix. Return to poll between
                // chunks to keep cancellation bounded.
                const size_t remaining=q.replay.size()-q.cursor;
                const size_t n=remaining>1 ? std::min<size_t>(32,remaining-1) : 1;
                for(size_t i=0;i<n;++i){
                    const auto token=q.replay[q.cursor++];
                    add(s,token,q.cursor==q.replay.size());
                }
