from confirm import *
def resume():
    verify()
    failures=[]
    for arm in 'PQ':
        try:layout(arm,'a')
        except Exception as ex:print('layout',arm,str(ex)[:110]);failures.append(arm)
    for n in range(1,3):
        try:
            launch('lane13-retry'+str(n)+'S','S','blind')
            break
        except RuntimeError as e:
            print(e)
            if 'inspect test log' not in str(e):raise
    try:layout('S','a')
    except Exception as ex:print('layout S',str(ex)[:110]);failures.append('S')
    for arm in plan[0]: launch('lane13-extra'+arm,arm)
    if failures:print('Review layout failures',failures)
if __name__=='__main__':resume()
